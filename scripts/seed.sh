set -euo pipefail
B=http://127.0.0.1:28081; J='Content-Type: application/json'
login(){ curl -sf $B/api/auth/login -H "$J" -d "{\"email\":\"$1\",\"password\":\"$2\"}" | jq -r .token; }
A=$(login verify@example.test verify-local-only-password)
api(){ local t=$1 m=$2 p=$3; shift 3; curl -s -w '\n[%{http_code}] '"$m $p"'\n' -X $m $B$p -H "Authorization: Bearer $t" -H "$J" "$@"; }
INV=$(curl -sf $B/api/admin/invites -H "Authorization: Bearer $A" -H "$J" -d '{"email":"second.author@example.test","name":"Second Author"}'); URL=$(jq -r .url <<<"$INV"); TOK=${URL##*token=}; echo "invite token len ${#TOK}"
api $A POST /api/auth/tokens/$TOK -d '{"password":"second-local-only-password"}' | tail -1
INV2=$(curl -sf $B/api/admin/invites -H "Authorization: Bearer $A" -H "$J" -d '{"email":"invited@example.test","name":"Invited Author"}'); jq -r .url <<<"$INV2" | sed 's#.*token=##' > $(dirname $0)/welcome-token
VEH='{"max_speed_kmh":200,"acceleration_ms2":0.7,"deceleration_ms2":0.7,"dwell_s":60}'; FW='[{"start_time":"06:00","end_time":"22:00","headway_s":3600}]'
ST=$(curl -s $B/api/scenarios/ca-hsr/stations | jq -c '[.[]|{name,lat:.location.coordinates[1],lng:.location.coordinates[0]}]')
pick(){ jq -c --arg re "$1" '[.[]|select(.name|test($re))]|sort_by(-.lat)|to_entries|map(.value+{seq:.key})' <<<"$ST"; }
mk(){ api $1 POST /api/services -d "$(jq -n --arg n "$2" --arg s "$3" --argjson st "$4" --argjson v "$VEH" --argjson f "$FW" '{route_slug:"ca-hsr-phase-1-san-francisco-to-anaheim",name:$n,subtext:$s,description:"An hourly electric service calling at every stop.",vehicle:$v,stops:$st,frequency_windows:$f}')" | cut -c1-220; }
jq -r '.[].name' <<<"$ST" | paste -sd, -
mk $A "Valley Electric" "Hourly through the Central Valley" "$(pick 'Fresno|Kings|Hanford|Bakersfield')"
mk $A "Bay Connector" "San Francisco to Gilroy" "$(pick 'San Francisco|Millbrae|San Jos|Gilroy')"
T2=$(login second.author@example.test second-local-only-password)
mk $T2 "Southland Local" "Los Angeles to Anaheim" "$(pick 'Los Angeles|Burbank|Anaheim')"
curl -s $B/api/services -H "Authorization: Bearer $A" | jq -c '.[]|{id,slug,name}'

wait_job(){ for _ in $(seq 1 60); do s=$(curl -s $B/api/jobs/$2 -H "Authorization: Bearer $1" | jq -r .status); [ "$s" = succeeded ] && return; [ "$s" = failed ] && break; sleep .5; done; echo "job $s"; }
pub(){ local j=$(curl -s -X POST $B/api/services/$2/compile -H "Authorization: Bearer $1" | jq -r .id); wait_job $1 $j; [ -z "${3:-}" ] || api $1 PUT /api/services/$2/publication | cut -c1-120; }
IDS=$(curl -s $B/api/services -H "Authorization: Bearer $A" | jq -r '.[].slug')
VE=$(grep valley <<<"$IDS"); BC=$(grep bay <<<"$IDS"); SL=$(curl -s $B/api/services -H "Authorization: Bearer $T2" | jq -r '.[]|select(.name=="Southland Local").slug')
pub $A $VE publish; pub $A $BC
api $T2 POST /api/services/$SL/handovers -d '{"to_email":"verify@example.test"}' | tail -1
SI=$(curl -s $B/api/services -H "Authorization: Bearer $A" | jq -c "[.[]|select(.name!=\"Southland Local\").id]")
api $A POST /api/user-scenarios -d "{\"name\":\"Central Valley network\",\"description\":\"Two electric lines for the valley and the bay.\",\"service_ids\":$SI}" | cut -c1-300
NS=$(curl -s $B/api/user-scenarios -H "Authorization: Bearer $A" | jq -r '.[0].slug')
echo "{\"line\":\"$VE\",\"line2\":\"$BC\",\"net\":\"$NS\",\"welcome\":\"$(cat $(dirname $0)/welcome-token)\"}" | tee $(dirname $0)/seed.json
