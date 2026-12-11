#!/bin/sh
# 把 WebDAV 口令写进 macOS 钥匙串（会话同步默认就从这里读）。
#
# 用法：
#   WEBDAV_USER=<用户> WEBDAV_HOST=<主机> sh scripts/set-dav-password.sh
#
# 会先删掉同名旧条目再写，避免留下两条不一致的记录。

set -eu

user="${WEBDAV_USER:-}"
host="${WEBDAV_HOST:-}"

if [ -z "$host" ] || [ -z "$user" ]; then
  echo "用法：WEBDAV_USER=<用户> WEBDAV_HOST=<主机> sh scripts/set-dav-password.sh" >&2
  exit 1
fi

printf 'WebDAV 口令（%s@%s，输入不回显）：' "$user" "$host"
stty -echo
IFS= read -r secret
stty echo
printf '\n'

if [ -z "${secret:-}" ]; then
  echo "口令为空，什么都没写。" >&2
  exit 1
fi

# -U：条目已存在时就地更新，避免 "The specified item already exists" 直接失败。
# 属性对齐已有条目（https / 443 / 路径 /），否则 -U 会另建一条。
security add-internet-password -U -s "$host" -a "$user" -r htps -p 443 -P / -w "$secret" >/dev/null
unset secret
echo "已写入钥匙串：$user@$host"
