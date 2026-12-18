# おーぷん２ちゃんねる サイトプラグイン（Siki）

Siki で [おーぷん２ちゃんねる](https://open2ch.net/) の板とスレッドを閲覧し、レスの書き込みとスレッドの作成（お絵描きつき）をするためのサイトプラグインです。

> **注意**: サイトプラグインは Siki 本体と同じ権限で動作します。このプラグインが通信する先は `*.open2ch.net` だけです。ファイル操作や子プロセスの起動はしません。

## 導入

Siki の「設定 › プラグイン › サイトプラグイン」の「登録一覧」から「おーぷん２ちゃんねる」を導入します。

以前の Siki に内蔵されていたおーぷん２ちゃんねるの対応は、このプラグインに置き換わりました。内蔵の対応で保存したログは、そのまま開けます（サーバー、板とスレッドのキー、レスの番号は内蔵と同じです）。

## 書き込むもの

書き込みは、利用者が Siki で書き込みの操作をしたときだけ行います。送る先と項目は次のとおりで、以前の内蔵の対応（Siki の 2ch 式の書き込み）と同じです。

| 操作 | 送る先 | 送る項目 |
| --- | --- | --- |
| レス | `POST https://<サーバー>/test/bbs.cgi` | `submit=書き込む`、時刻（`time`。50〜80 秒前）、板（`bbs`）、スレッド（`key`）、名前（`FROM`）、メール（`mail`）、本文（`MESSAGE`）、お絵描き（`oekaki`。描いたときだけ） |
| スレッドの作成 | `POST https://<サーバー>/test/bbs.cgi` | `submit=新規スレッド作成`、時刻、板、名前、メール、本文、題名（`subject`）、お絵描き |

- フォームは UTF-8 で送ります。ヘッダーは `x-requested-with: XMLHttpRequest`、`content-type: application/x-www-form-urlencoded; charset=UTF-8`、`referer`（スレッドか板の URL）です。
- お絵描きは Siki で描いた 490×200 の PNG を base64 にして `oekaki` で送ります。
- サイトが `success:` で答えたときに、書き込めたものとします。エラーの文（赤字の太字）はそのまま Siki のエラーとして表示します。
- 「書き込み確認」のページが返ったときは Siki が確認を出し、確認のページの隠し項目を、確認して書き込むときにいっしょに送ります（プラグインの保存領域にサーバーごとに置き、書き込めたら消します）。「認証」「同意」を求められたときも確認にします。応答が `*.open2ch.net` の https の URL だけのときは、その URL を Siki のブラウザで開きます。

## 対応する URL

| URL | 開くもの |
| --- | --- |
| `https://<サーバー>.open2ch.net/<板>/` | 板のスレッドの一覧 |
| `https://<サーバー>.open2ch.net/test/read.cgi/<板>/<スレッド>/` | スレッド |
| `https://<サーバー>.open2ch.net/test/read.cgi/<板>/<スレッド>/<番号>` | スレッドの指定したレス（`<番号>-<番号>` は先頭のレス） |

`open2ch.net` そのもの、`test`、`menu` は板にしません。

## 動作

- 一覧は板のページ（`<meta http-equiv="refresh">` があれば移った先）を読みます。板名はページの題名から、名無しの名前は「名無し」、スレッドの上限は 1000 です。
- スレッドはスレッドのページを読みます。最初は `…/1-`、更新では保存済みのレスの次の番号から（`…/<番号>-`）だけを読みます。新しいレスがなければ何も変えません。
- ページにない番号（削除されたレス）は「このレスは削除されています。」と表示します。
- 本文の画像と YouTube のリンクは URL にし、Siki の画像・動画の表示に任せます。
- 名前のあとの `■忍【LV…】` は補助名とレスのレベルにします。レベルは NG の「レスのレベル」に使えます。
- 本文の `||ネタバレ||`、`**太字**`、`__下線__`、`*斜体*`、`~~取り消し線~~` は Siki が装飾して表示します（`siki.thread.markup`）。

### 内蔵の対応から変わったこと

- 名前の `◆` のあとをトリップとして扱います（内蔵は名前の一部として表示していました）。
- 名前の `&`、`<`、`>` を実体参照にしてから渡します（Siki は名前を HTML として扱うため）。表示は変わりません。

## 開発

Node.js 20 以降が必要です。

| コマンド | 内容 |
| --- | --- |
| `npm test` | `test/` の試験を実行します。サイトと同じ形の応答を試験の中で作り、ネットワークには接続しません。 |
| `npm run typecheck` | TypeScript の型を検査します。 |
| `npm run build` | `dist/index.js` を作ります。 |
| `npm run validate` | ビルドしたうえで、package.json と `dist/index.js` を Siki と同じ規則で検査します。 |
| `npm run pack` | 配布用の `release/open2ch-<version>.siki-site.zip` を作り、SHA-256 を表示します。 |

`v1.0.0` のようなタグを push すると、GitHub Actions（`release.yml`）が zip を作って Release に添付します。新しい版は、登録一覧（[sikiapp/siki-site-plugins](https://github.com/sikiapp/siki-site-plugins)）の `index.json` の `versions` に追加します。書き込みの宣言（`siki.post`）を変えたときは、登録一覧の `post` も合わせます。

HTML は以前の内蔵の対応と同じ `htmlparser2` で読み、本文は同じ規則で書き出します。そのため `dist/index.js` には `htmlparser2`、`domutils`、`dom-serializer` が入ります（約 170KB）。

SDK は npm の [`@romtenma/siki-site-plugin-sdk`](https://www.npmjs.com/package/@romtenma/siki-site-plugin-sdk) を使います。本文の装飾（`siki.thread.markup`）とレスのレベル（`Post.level`）を扱える版の SDK が要ります。

## ライセンス

MIT
