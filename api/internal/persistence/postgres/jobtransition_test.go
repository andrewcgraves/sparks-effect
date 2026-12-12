package postgres_test

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"testing"
	"time"

	"github.com/andrewcgraves/sparks-effect-api/internal/handler"
	"github.com/andrewcgraves/sparks-effect-api/internal/ids"
	"github.com/andrewcgraves/sparks-effect-api/internal/persistence/postgres"
	"github.com/andrewcgraves/sparks-effect-api/internal/transit"
)

// Every column a status write touches, so a terminal job that changes in any
// of them is caught.
type jobSnapshot struct {
	Status    string
	Error     string
	Result    string
	UpdatedAt time.Time
}

type jobWrite int

const (
	writeRunning jobWrite = iota
	writeSucceed
	writeFail
	writeSweep
)

var jobWrites = map[jobWrite]struct {
	name string
	to   string
}{
	writeRunning: {"mark-running", transit.JobStatusRunning},
	writeSucceed: {"succeed", transit.JobStatusSucceeded},
	writeFail:    {"fail", transit.JobStatusFailed},
	writeSweep:   {"stale-sweep", transit.JobStatusFailed},
}

// Each kind's writes are the store calls its writers make: the worker and
// failIfStale for routing jobs, compile.run and failIfCompileInterrupted for
// compile jobs. n makes every write's payload distinct.
type jobKindUnderTest struct {
	name   string
	create func(t *testing.T, repo *postgres.Repo) string
	read   func(t *testing.T, repo *postgres.Repo, id string) jobSnapshot
	write  func(repo *postgres.Repo, id string, w jobWrite, n int) (refused bool, err error)
}

func jobKindsUnderTest(t *testing.T, repo *postgres.Repo) []jobKindUnderTest {
	t.Helper()
	ctx := context.Background()
	seedCompileJob(t, repo, routingCompileJobID)

	routing := jobKindUnderTest{
		name: "routing",
		create: func(t *testing.T, repo *postgres.Repo) string {
			j := transit.RoutingJob{
				ID: newID(t), Status: transit.JobStatusQueued,
				CompileJobID: routingCompileJobID, Mode: transit.TravelModeWalk, BudgetMins: 30,
			}
			if err := repo.CreateRoutingJob(ctx, &j); err != nil {
				t.Fatalf("CreateRoutingJob: %v", err)
			}
			return j.ID
		},
		read: func(t *testing.T, repo *postgres.Repo, id string) jobSnapshot {
			j, ok, err := repo.GetRoutingJobByID(ctx, id)
			if err != nil || !ok {
				t.Fatalf("GetRoutingJobByID: ok=%v err=%v", ok, err)
			}
			return jobSnapshot{j.Status, j.Error, string(j.Result), j.UpdatedAt}
		},
		write: func(repo *postgres.Repo, id string, w jobWrite, n int) (bool, error) {
			var err error
			switch w {
			case writeRunning:
				err = repo.MarkRoutingJobRunning(ctx, id)
			case writeSucceed:
				err = repo.SucceedRoutingJob(ctx, id, handler.JobSucceededBody{Result: fmt.Appendf(nil, `{"n":%d}`, n)})
			case writeFail:
				err = repo.FailRoutingJob(ctx, id, fmt.Sprintf("worker failure %d", n))
			case writeSweep:
				err = repo.FailRoutingJob(ctx, id, fmt.Sprintf("stale %d", n))
			}
			// The worker reads 404, which this becomes, as "discard the message".
			if errors.Is(err, handler.ErrJobNotFound) {
				return true, nil
			}
			return false, err
		},
	}

	compile := jobKindUnderTest{
		name: "compile",
		create: func(t *testing.T, repo *postgres.Repo) string {
			id := newID(t)
			if err := repo.CreateJob(ctx, transit.Job{ID: id, Kind: transit.JobKindCompileScenario, Status: transit.JobStatusQueued}); err != nil {
				t.Fatalf("CreateJob: %v", err)
			}
			return id
		},
		read: func(t *testing.T, repo *postgres.Repo, id string) jobSnapshot {
			j, ok, err := repo.GetJobByID(ctx, id)
			if err != nil || !ok {
				t.Fatalf("GetJobByID: ok=%v err=%v", ok, err)
			}
			return jobSnapshot{j.Status, j.Error, fmt.Sprint(j.CompiledServiceIDs), j.UpdatedAt}
		},
		write: func(repo *postgres.Repo, id string, w jobWrite, n int) (bool, error) {
			var err error
			switch w {
			case writeRunning:
				err = repo.UpdateJobStatus(ctx, id, transit.JobStatusRunning, "")
			case writeSucceed:
				var serviceID string
				if serviceID, err = ids.NewUUID(); err != nil {
					return false, err
				}
				err = repo.CompleteJob(ctx, id, transit.TransitGraph{}, []string{serviceID})
			case writeFail:
				err = repo.UpdateJobStatus(ctx, id, transit.JobStatusFailed, fmt.Sprintf("compile failure %d", n))
			case writeSweep:
				failed, err := repo.FailInterruptedJob(ctx, id, fmt.Sprintf("interrupted %d", n))
				return !failed, err
			}
			// compile.run treats every failed write alike, so the store has no
			// sentinel for a refusal. A database error on an unfinished job
			// still fails the test, as a refusal the model did not expect.
			return err != nil, nil
		},
	}
	return []jobKindUnderTest{routing, compile}
}

func newID(t *testing.T) string {
	t.Helper()
	id, err := ids.NewUUID()
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func isTerminal(status string) bool {
	return status == transit.JobStatusSucceeded || status == transit.JobStatusFailed
}

// The two races the stale sweeps allowed: a sweep that read a running job
// writes failed after the worker succeeded it, and a worker that was only slow
// succeeds a job the sweep already failed.
func TestATerminalJobRefusesEveryStatusWrite(t *testing.T) {
	repo, _ := freshRepo(t)
	for _, kind := range jobKindsUnderTest(t, repo) {
		for _, finish := range []jobWrite{writeSucceed, writeFail} {
			for w := range jobWrites {
				t.Run(fmt.Sprintf("%s/%s/then-%s", kind.name, jobWrites[finish].name, jobWrites[w].name), func(t *testing.T) {
					id := kind.create(t, repo)
					if refused, err := kind.write(repo, id, finish, 0); err != nil || refused {
						t.Fatalf("finishing the job: refused=%v err=%v", refused, err)
					}
					before := kind.read(t, repo, id)

					refused, err := kind.write(repo, id, w, 1)
					if err != nil {
						t.Fatalf("write: %v", err)
					}
					if !refused {
						t.Error("write reported success on a terminal job")
					}
					if after := kind.read(t, repo, id); after != before {
						t.Errorf("terminal job changed:\n before %+v\n after  %+v", before, after)
					}
				})
			}
		}
	}
}

// Random interleavings of every writer, with each stale sweep split into the
// read that decides it and the write that follows, as failIfStale and
// failIfCompileInterrupted do. Invariant: once terminal, nothing changes.
func TestRandomJobWriteSequencesNeverChangeATerminalJob(t *testing.T) {
	repo, _ := freshRepo(t)
	seed := uint64(time.Now().UnixNano())
	t.Logf("seed %d", seed)
	rng := rand.New(rand.NewPCG(seed, 0))

	const sweepRead = jobWrite(-1)
	events := []jobWrite{writeRunning, writeSucceed, writeFail, writeSweep, sweepRead}

	for _, kind := range jobKindsUnderTest(t, repo) {
		for seq := range 150 {
			id := kind.create(t, repo)
			var history []string
			sweepSaw := ""
			for n := range 1 + rng.IntN(8) {
				ev := events[rng.IntN(len(events))]
				before := kind.read(t, repo, id)
				if ev == sweepRead {
					sweepSaw = before.Status
					history = append(history, "sweep-read")
					continue
				}
				if ev == writeSweep {
					// A sweep writes only after reading an unfinished job.
					saw := sweepSaw
					sweepSaw = ""
					if saw == "" || isTerminal(saw) {
						continue
					}
				}
				history = append(history, jobWrites[ev].name)

				refused, err := kind.write(repo, id, ev, n)
				if err != nil {
					t.Fatalf("%s seq %d %v: %v", kind.name, seq, history, err)
				}
				after := kind.read(t, repo, id)
				switch {
				case isTerminal(before.Status) && (!refused || after != before):
					t.Fatalf("%s seq %d %v: terminal job changed (refused=%v):\n before %+v\n after  %+v",
						kind.name, seq, history, refused, before, after)
				case !isTerminal(before.Status) && (refused || after.Status != jobWrites[ev].to):
					t.Fatalf("%s seq %d %v: %s -> %s refused=%v, ended %s",
						kind.name, seq, history, before.Status, jobWrites[ev].to, refused, after.Status)
				}
			}
		}
	}
}
