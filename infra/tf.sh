#!/usr/bin/env bash
# Terraform for one environment, with that environment's state and settings:
#
#   ./tf.sh staging plan
#   ./tf.sh production apply
set -euo pipefail

usage='usage: tf.sh staging|production COMMAND [ARGUMENTS]'
environment=${1:?$usage}
command=${2:?$usage}
shift 2
[[ $environment == staging || $environment == production ]] || { echo "$usage" >&2; exit 2; }
cd "$(dirname "$0")"

for file in "environments/$environment.private.tfvars" "environments/$environment.tfbackend"; do
  [[ -f $file ]] || { echo "tf.sh: $file is missing; see the example files beside it" >&2; exit 2; }
done

# A folder each, so that one environment's state is never used with the other's settings.
export TF_DATA_DIR=".terraform-$environment"
terraform init -input=false -backend-config="environments/$environment.tfbackend" >/dev/null

case $command in
  plan | apply | destroy | refresh | import | console)
    exec terraform "$command" -var-file="environments/$environment.tfvars" \
      -var-file="environments/$environment.private.tfvars" "$@"
    ;;
  *) exec terraform "$command" "$@" ;;
esac
