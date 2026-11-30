#!/bin/sh
# TEST DOUBLE for the Hermes CLI (see hermes-stub.ts). Not Hermes Agent.
exec npx tsx "$(dirname "$0")/hermes-stub.ts" "$@"
