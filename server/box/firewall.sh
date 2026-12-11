#!/bin/bash
# The sandbox network (172.30.0.0/24) may reach the internet, but not this server itself (relay, SSH,
# anything listening) and not private or link-local addresses. Run at boot by hana-box-firewall.service.
set -e
NET=172.30.0.0/24
iptables -C INPUT -s $NET -j DROP 2>/dev/null || iptables -I INPUT -s $NET -j DROP
for d in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
  iptables -C DOCKER-USER -s $NET -d $d -j DROP 2>/dev/null || iptables -I DOCKER-USER -s $NET -d $d -j DROP
done
