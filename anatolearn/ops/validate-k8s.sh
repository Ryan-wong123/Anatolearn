#!/usr/bin/env bash
# Builds the Kubernetes manifests (base and every overlay) with kustomize and checks the output against the Kubernetes API schemas
# with kubeconform, strictly (unknown fields fail). Needs no cluster. Tools are downloaded once into a cache folder at pinned versions
# and checked against their published SHA-256 sums; kustomize and kubeconform already on PATH are used as they are.
#   K8S_VERSIONS   space-separated Kubernetes versions to validate against (default "1.28.0 1.31.0")
#   TOOLS_DIR      where the tools are cached (default ${TMPDIR:-/tmp}/anatolearn-k8s-tools)
set -euo pipefail
cd "$(dirname "$0")/.."
KUBECONFORM_VERSION=0.6.7
KUBECONFORM_SHA256=95f14e87aa28c09d5941f11bd024c1d02fdc0303ccaa23f61cef67bc92619d73
KUSTOMIZE_VERSION=5.4.3
KUSTOMIZE_SHA256=3669470b454d865c8184d6bce78df05e977c9aea31c30df3c669317d43bcc7a7
tools=${TOOLS_DIR:-${TMPDIR:-/tmp}/anatolearn-k8s-tools}
fetch() {   # name url sha256 archive-member
  [ -x "$tools/$1" ] && return
  mkdir -p "$tools"
  curl -fsSL -o "$tools/$1.tgz" "$2"
  echo "$3  $tools/$1.tgz" | sha256sum -c - >/dev/null || { echo "Checksum mismatch for $1" >&2; exit 1; }
  tar -xzf "$tools/$1.tgz" -C "$tools" "$4"
  rm -f "$tools/$1.tgz"
}
if ! command -v kubeconform >/dev/null; then
  fetch kubeconform "https://github.com/yannh/kubeconform/releases/download/v$KUBECONFORM_VERSION/kubeconform-linux-amd64.tar.gz" "$KUBECONFORM_SHA256" kubeconform
  kubeconform() { "$tools/kubeconform" "$@"; }
fi
if ! command -v kustomize >/dev/null; then
  fetch kustomize "https://github.com/kubernetes-sigs/kustomize/releases/download/kustomize%2Fv$KUSTOMIZE_VERSION/kustomize_v${KUSTOMIZE_VERSION}_linux_amd64.tar.gz" "$KUSTOMIZE_SHA256" kustomize
  kustomize() { "$tools/kustomize" "$@"; }
fi
status=0
for dir in k8s/base k8s/overlays/*/; do
  dir=${dir%/}
  rendered=$(mktemp --suffix=.yaml)   # kubeconform ignores files without a .yaml extension
  kustomize build "$dir" > "$rendered" || { echo "kustomize build failed for $dir" >&2; status=1; continue; }
  for version in ${K8S_VERSIONS:-1.28.0 1.31.0}; do
    printf '%s against Kubernetes %s: ' "$dir" "$version"
    summary=$(kubeconform -strict -summary -kubernetes-version "$version" "$rendered" | tail -n 1) || status=1
    echo "$summary"
    # Zero resources checked is a failure, not a pass: it means nothing was validated.
    [[ $summary =~ ([0-9]+)\ resources?\ found ]] && [ "${BASH_REMATCH[1]}" -gt 0 ] || { echo "No resources were validated for $dir" >&2; status=1; }
  done
  rm -f "$rendered"
done
exit $status
