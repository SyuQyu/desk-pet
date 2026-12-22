#!/bin/bash
# One-time (and safe to re-run) setup of Hana's sandbox on the VPS, as root:
#   bash /home/deskpet/app/server/box/setup.sh
# Installs Docker, builds the hana-box image, makes the sandbox network and its firewall, and lets the
# deskpet user run /usr/local/bin/hana-box (only that) through sudo. deskpet is NOT in the docker group:
# docker access is root access, so it gets this one narrow door instead.
set -e
cd "$(dirname "$0")"
command -v docker >/dev/null || { apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io; }
systemctl enable --now docker
docker build -t hana-box .
docker network inspect hanabox >/dev/null 2>&1 || docker network create --subnet 172.30.0.0/24 hanabox
install -m 755 -o root -g root hana-box /usr/local/bin/hana-box
install -m 755 -o root -g root firewall.sh /usr/local/sbin/hana-box-firewall
cat > /etc/systemd/system/hana-box-firewall.service <<'UNIT'
[Unit]
Description=Firewall for Hana's sandbox network
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/hana-box-firewall
RemainAfterExit=yes
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload && systemctl enable --now hana-box-firewall && systemctl restart hana-box-firewall
echo 'deskpet ALL=(root) NOPASSWD: /usr/local/bin/hana-box' > /etc/sudoers.d/hana-box
chmod 440 /etc/sudoers.d/hana-box && visudo -c -q
install -d -o 1000 -g 1000 -m 755 /srv/hana-box/work
# Files the user sends her: written by the app, read-only for her scripts.
install -d -o deskpet -g deskpet -m 755 /srv/hana-box/inbox
echo "hana-box ready"
