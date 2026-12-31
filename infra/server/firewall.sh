#!/usr/bin/env bash
# Firewall rules on the server itself, which Google's firewall cannot express. They are applied
# whenever Docker or the stack starts, and are not kept across a reboot. Safe to run again: our
# rules live in two chains of their own, emptied and refilled, so a changed setting takes effect.
#
#   1. Caddy, which faces the internet, may not reach the metadata server, which hands out this
#      server's Google identity. (Lora has no route out at all.)
#   2. Only root may connect to the metadata server over TCP, so that a login without sudo, such as
#      the deploy account, cannot take that identity. Name lookups (port 53) are left alone.
#      LORA_BLOCK_METADATA_FOR_USERS=false turns this rule off.
#   3. At most LORA_CONNECTIONS_PER_ADDRESS open connections from one address to ports 80 and 443,
#      or no limit when it is 0.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
setting() { sed -n "s/^$1=//p" "$here/stack.env" 2>/dev/null | tail -n 1; }
edge=$(setting LORA_EDGE_SUBNET)
block_users=$(setting LORA_BLOCK_METADATA_FOR_USERS)
limit=$(setting LORA_CONNECTIONS_PER_ADDRESS)
limit=${limit:-100}
metadata=169.254.169.254

# own_chain NAME PARENT: an empty chain of ours, which PARENT goes through first.
own_chain() {
  iptables -w -N "$1" 2>/dev/null || true
  iptables -w -F "$1"
  iptables -w -C "$2" -j "$1" 2>/dev/null || iptables -w -I "$2" -j "$1"
}

own_chain LORA-OUTPUT OUTPUT
if [[ $block_users != false ]]; then
  iptables -w -A LORA-OUTPUT -d "$metadata" -p tcp ! --dport 53 -m owner ! --uid-owner 0 \
    -j REJECT --reject-with tcp-reset
fi

# Docker sends forwarded traffic through DOCKER-USER, and never empties it.
own_chain LORA-FORWARD DOCKER-USER
iptables -w -A LORA-FORWARD -s "${edge:-172.30.10.0/24}" -d "$metadata" -p tcp -j DROP
if [[ $limit != 0 ]]; then
  # `--ctstate DNAT` is traffic that came in to a published port.
  iptables -w -A LORA-FORWARD -p tcp --syn -m conntrack --ctstate DNAT -m multiport --dports 80,443 \
    -m connlimit --connlimit-above "$limit" --connlimit-mask 32 -j REJECT --reject-with tcp-reset
fi
