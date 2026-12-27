#!/bin/bash
# 让 Claude 能登录实验虚拟机。用法：bash setup-vm-login.sh [虚拟机地址]，不写就用 192.168.64.10。只需运行一次；密码由你自己输入，不会保存。
set -e
IP="${1:-192.168.64.10}"; KEY="$HOME/.ssh/skydive_lab"
mkdir -p "$HOME/.ssh"; chmod 700 "$HOME/.ssh"
[ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N '' -C skydive-lab -f "$KEY"
read -r -p '虚拟机里的用户名（在虚拟机终端输入 whoami 可以看到）: ' U
case "$U" in ''|*[!A-Za-z0-9._-]*) echo '用户名不对，请重来'; exit 1;; esac
echo '接下来会问两三次虚拟机的密码。'
ssh-copy-id -i "$KEY.pub" -o StrictHostKeyChecking=accept-new "$U@$IP"
# 只在这台虚拟机里：以后装软件不再问密码。先检查写法，再放进去。
ssh -t -i "$KEY" "$U@$IP" "echo '$U ALL=(ALL) NOPASSWD: ALL' > /tmp/skydive-lab && sudo visudo -cf /tmp/skydive-lab && sudo install -m 440 -o root -g wheel /tmp/skydive-lab /etc/sudoers.d/skydive-lab; rm -f /tmp/skydive-lab"
ssh -i "$KEY" -o BatchMode=yes "$U@$IP" 'sudo -n true' && printf '%s\n' "$U" > "$(dirname "$0")/vm-user.txt" && echo '好了，回去告诉 Claude：虚拟机可以登录了。'
