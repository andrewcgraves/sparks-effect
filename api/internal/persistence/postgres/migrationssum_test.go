package postgres

import (
	"crypto/sha256"
	"encoding/hex"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"path"
	"strings"
	"testing"
)

const migrationsSumPath = "migrations/migrations.sum"

var appendMigrationsSum = flag.Bool("append-migrations-sum", false,
	"append every migration missing from "+migrationsSumPath+"; never rewrites a listed one")

// TestMigrationsSum pins every merged migration by the SHA-256 of the bytes
// goose runs. A shipped migration never reruns, so an edit to one changes the
// code without changing any database it already ran on.
func TestMigrationsSum(t *testing.T) {
	raw, err := os.ReadFile(migrationsSumPath)
	if err != nil {
		t.Fatal(err)
	}
	pinned := map[string]string{}
	lineNo := 0
	for line := range strings.Lines(string(raw)) {
		lineNo++
		sum, name, ok := strings.Cut(strings.TrimSuffix(line, "\n"), "  ")
		if !ok {
			t.Fatalf("%s:%d: want \"<sha256>  <file>\", got %q", migrationsSumPath, lineNo, line)
		}
		if _, dup := pinned[name]; dup {
			t.Fatalf("%s:%d: %s is listed twice", migrationsSumPath, lineNo, name)
		}
		pinned[name] = sum
	}

	files, err := fs.Glob(migrationsFS, "migrations/*.sql")
	if err != nil {
		t.Fatal(err)
	}
	var unlisted []string
	for _, file := range files {
		body, err := migrationsFS.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		name, got := path.Base(file), sha256.Sum256(body)
		want, listed := pinned[name]
		delete(pinned, name)
		switch {
		case !listed:
			unlisted = append(unlisted, fmt.Sprintf("%s  %s\n", hex.EncodeToString(got[:]), name))
		case want != hex.EncodeToString(got[:]):
			t.Errorf("%s changed after it was pinned in %s. A merged migration has already run and "+
				"will not run again: revert the edit and add a new migration. If it has not merged to "+
				"main yet, delete its line from %s and run `make -C api migrations-sum`.",
				name, migrationsSumPath, migrationsSumPath)
		}
	}
	for name := range pinned {
		t.Errorf("%s is pinned in %s but missing: a merged migration is never deleted", name, migrationsSumPath)
	}

	if len(unlisted) == 0 {
		return
	}
	if !*appendMigrationsSum {
		t.Errorf("%d migration(s) not in %s: run `make -C api migrations-sum` and commit the result:\n%s",
			len(unlisted), migrationsSumPath, strings.Join(unlisted, ""))
		return
	}
	kept := string(raw)
	if kept != "" && !strings.HasSuffix(kept, "\n") {
		kept += "\n"
	}
	if err := os.WriteFile(migrationsSumPath, []byte(kept+strings.Join(unlisted, "")), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Logf("appended to %s:\n%s", migrationsSumPath, strings.Join(unlisted, ""))
}
