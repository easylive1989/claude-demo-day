#!/bin/sh
# 部署前替 CSS、JS 的網址加上版本號（?v=…），避免瀏覽器把新頁面配到快取裡的舊程式。
# 用法：stamp-assets.sh <網站資料夾> <版本>。會直接改檔案，請對複本執行。
set -eu
DIR=$1
export V=$2
perl -pi -e 's{((?:src|href)="assets/[^"?]+\.(?:js|css))"}{$1?v=$ENV{V}"}g' "$DIR"/*.html
perl -pi -e "s{((?:from|import) '\./[^'?]+\.js)'}{\$1?v=\$ENV{V}'}g" "$DIR"/assets/js/*.js
