#!/usr/bin/env bash
# Add an ARM build to a release that is already in the image store, so the same
# tag starts on both servers during the move (deploy/aws/README.md, "Moving to
# the faster server"). The x86 build under the tag stays exactly as it is.
#
#   scripts/add-arm-image.sh api <sha7>       the API of that release
#   scripts/add-arm-image.sh console <sha7>   the Engineering Console's API
#
# Changes the image store only: no server, database or customer sees it.
# Runs on an ARM machine from .github/workflows/arm-image.yml.
set -euo pipefail
WHAT=${1:-} SHA7=${2:-}
stop() { printf 'Stopped: %s\n' "$1" >&2; exit 1; }
case "$WHAT" in api|console) ;; *) stop "say api or console, then the release." ;; esac
[[ "$SHA7" =~ ^[0-9a-f]{7}$ ]] || stop "'$SHA7' is not a release (seven characters of a commit)."
cd "$(dirname "$0")/.."
export AWS_DEFAULT_REGION=${AWS_REGION:-ap-south-1}
COMMIT=$(git rev-parse --verify --quiet "$SHA7^{commit}") || stop "no commit $SHA7 here."

REPO=$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com/clor/$WHAT
aws ecr get-login-password | docker login --username AWS --password-stdin "${REPO%%/*}" >/dev/null
platforms() { docker buildx imagetools inspect --raw "$REPO:$SHA7" | node -e '
  const m = JSON.parse(require("fs").readFileSync(0, "utf8"));
  console.log((m.manifests || []).map((x) => x.platform?.architecture).filter((a) => a && a !== "unknown").sort().join(" "));'; }
HAVE=$(platforms)
case " $HAVE " in
  *' arm64 '*) echo "$WHAT $SHA7 already has an ARM build."; exit 0 ;;
  *' amd64 '*) ;;
  *) stop "$WHAT $SHA7 has no x86 build under its tag (found: ${HAVE:-nothing})." ;;
esac

WORK=$(mktemp -d); BOX=
cleanup() {
  [ -z "$BOX" ] || docker rm "$BOX" >/dev/null 2>&1 || true
  docker buildx rm clor-arm >/dev/null 2>&1 || true
}
trap cleanup EXIT
# The release's own source, not today's.
git archive "$COMMIT" server docker console/api | tar -x -C "$WORK"
if [ "$WHAT" = api ]; then
  # The on-site connector is signed once per release and is the same file on
  # every processor: take it from the x86 build instead of making an unsigned one.
  BOX=$(docker create --platform linux/amd64 "$REPO:$SHA7")
  docker cp "$BOX:/app/dist-agent" "$WORK/server/dist-agent"
  FILE=$WORK/docker/api.cloudrun.Dockerfile CONTEXT=$WORK/server
else
  FILE=$WORK/console/api/Dockerfile CONTEXT=$WORK/console/api
fi
revision=()
if [ "$WHAT" = console ]; then revision=(--build-arg "CONSOLE_REVISION=$COMMIT"); fi
docker buildx create --name clor-arm --driver docker-container >/dev/null
docker buildx build --builder clor-arm --platform linux/arm64 --provenance=false "${revision[@]}" -f "$FILE" \
  --metadata-file "$WORK/built.json" \
  --output "type=image,name=$REPO,push-by-digest=true,name-canonical=true,push=true" "$CONTEXT"
DIGEST=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))["containerimage.digest"]' "$WORK/built.json")
[[ "$DIGEST" == sha256:* ]] || stop "the build gave no digest; the tag was not touched."
docker buildx imagetools create -t "$REPO:$SHA7" "$REPO:$SHA7" "$REPO@$DIGEST"
HAVE=$(platforms)
[ "$HAVE" = "amd64 arm64" ] || stop "$WHAT $SHA7 now has '$HAVE', expected both builds."
echo "$WHAT $SHA7 now starts on both servers."
