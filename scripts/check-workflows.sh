#!/bin/sh
set -eu
# Fixed upstream version; actionlint also invokes shellcheck when available.
go install github.com/rhysd/actionlint/cmd/actionlint@v1.7.12
"$(go env GOPATH)/bin/actionlint" -color
