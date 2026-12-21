#!/bin/sh
# 本機測試資料：關閉 Luma 檢查並投幾件作品
API=${API:-http://localhost:8787/api}
post() { curl -s -X POST -H 'Content-Type: text/plain' --data "$1" "$API"; echo; }
post '{"action":"admin","password":"admin","op":"setConfig","patch":{"luma_check":false}}' > /dev/null
post '{"action":"submit","title":"倒數十秒的台北 101 煙火","name":"小明","email":"ming@example.com","link_url":"https://example.com/101","category":"fireworks"}'
post '{"action":"submit","title":"拍手接龍","name":"Amy","email":"amy@example.com","link_url":"https://example.org/clap","category":"game"}'
post '{"action":"submit","title":"用 Claude 寫的年度回顧產生器","name":"Kevin Huang","email":"kevin@example.com","link_url":"https://example.net/recap","category":"other"}'
post '{"action":"submit","title":"像素風跨年貪吃蛇","name":"Amy","email":"amy@example.com","link_url":"https://example.org/snake","category":"game"}'
post '{"action":"admin","password":"admin","op":"addWork","title":"範例煙火：拍手就放","author_name":"主辦方","link_url":"https://example.com/sample","category":"fireworks","is_sample":true}'
