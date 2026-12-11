
// ==========================================
// 1. 設定値（config.local.js があればそこから読み込み、なければプレースホルダー）
// ==========================================
const appConfig = window.APP_CONFIG || {}; // 未読み込みでもエラーにならないように受け取る
const TMDB_API_KEY = String(appConfig.TMDB_API_KEY || "YOUR_TMDB_API_KEY").trim(); // TMDbキーを取得
const GOOGLE_BOOKS_API_KEY = String(appConfig.GOOGLE_BOOKS_API_KEY || "").trim(); // Google Booksキーを取得

// ==========================================
// 2. HTML要素の取得
// ==========================================
const searchForm = document.getElementById("searchForm"); // 検索フォーム全体を取得
const queryInput = document.getElementById("queryInput"); // 作品名入力欄を取得
const authorInput = document.getElementById("authorInput"); // 著者名・原作者名の入力欄を取得（任意）
const bookListEl = document.getElementById("bookList"); // 「本」列の表示エリアを取得
const movieListEl = document.getElementById("movieList"); // 「映画」列の表示エリアを取得
const animeListEl = document.getElementById("animeList"); // 「アニメ」列の表示エリアを取得
const statusEl = document.getElementById("status"); // 進行状況やメッセージ表示エリアを取得

// ==========================================
// 3. 文字列整形・共通ヘルパー
// ==========================================
// 文字列から4桁の西暦年を取り出す（取れなければ null）
function extractYear(dateStr) {
  const match = String(dateStr || "").match(/^(\d{4})/); // 先頭の4桁の数字を検索
  return match ? Number(match[1]) : null; // 数値化して返す（なければ null）
}

// あらすじに含まれるHTMLタグを落として読みやすいテキストにする
function stripHtmlTags(text) {
  return String(text || "") // 文字列に変換
    .replace(/<[^>]*>/g, " ") // HTMLタグを空白に置換
    .replace(/\s+/g, " ") // 連続する空白を1つにまとめる
    .trim(); // 前後の空白を削除
}

// XSS対策：HTMLとして危険な文字をエスケープする
function escapeHtml(str) {
  return String(str) // 文字列に変換
    .replace(/&/g, "&amp;") // & を変換
    .replace(/</g, "&lt;") // < を変換
    .replace(/>/g, "&gt;") // > を変換
    .replace(/"/g, "&quot;") // " を変換
    .replace(/'/g, "&#39;"); // ' を変換
}

// 全角の英数字・カッコ・スペースを半角側に寄せて表示表記を揃える関数
function normalizeDisplayTitle(title) {
  return String(title || "") // 文字列に変換
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)) // 全角英数字を半角に変換
    .replace(/（/g, "(") // 全角開きカッコを半角 "(" に統一
    .replace(/）/g, ")") // 全角閉じカッコを半角 ")" に統一
    .replace(/\u3000/g, " ") // 全角スペースを半角スペースに変換
    .replace(/\s*\(\s*(\d+)\s*\)/g, " ($1)") // 数字カッコ内の余分な空白を整え、直前に半角スペース1つで統一
    .replace(/\s+/g, " ") // 連続する空白を1つにまとめる
    .trim(); // 前後の空白を削除
}

// 著者名を比較しやすい形に正規化する関数
function normalizeAuthorName(name) {
  return normalizeDisplayTitle(name) // まず全角半角やカッコを整える
    .toLowerCase() // 英字の小文字化
    .replace(/[\s・･,，/／&＆]/g, "") // スペースや区切り記号を除去
    .trim(); // 前後の空白を削除
}

// 入力された著者名から検索・照合用の表記候補を返す関数
function expandAuthorVariants(rawName) {
  const base = String(rawName || "").trim(); // 前後の空白を削除
  if (!base) return []; // 空文字なら空配列を返す

  const compact = base.replace(/[\s・･,，/／&＆]/g, ""); // スペースや区切り記号を除いた表記も候補に入れる
  return compact && compact !== base ? [base, compact] : [base]; // 重複を避けて配列で返す
}

// 対象アイテムが指定された著者名に一致・関連するかを判定する関数
function matchesAuthorQuery(item, rawAuthorQuery) {
  const variants = expandAuthorVariants(rawAuthorQuery); // 入力著者名の表記候補を展開
  if (variants.length === 0) return true; // 未入力なら常に true（制限なし）

  const normalizedTargets = variants // 比較用に正規化したターゲット一覧
    .map((v) => normalizeAuthorName(v))
    .filter(Boolean); // 空文字を除外

  const itemAuthors = Array.isArray(item.authors) // 本の authors 配列があれば結合
    ? item.authors.map((a) => normalizeAuthorName(a)).join(" ")
    : ""; // 映画やアニメなど著者配列がない場合は空文字
  const titleText = normalizeDisplayTitle(item.title || "") // タイトル側にも原作者名が含まれるケースに対応
    .toLowerCase() // 小文字化
    .replace(/[\s・･,，/／&＆]/g, ""); // 比較用に空白と区切り記号を除去
  const combinedText = normalizeDisplayTitle( // メタ情報やあらすじと結合して正規化
    `${itemAuthors} ${item.metaLabel || ""} ${item.overview || ""}`
  )
    .toLowerCase() // 小文字化
    .replace(/[\s・･,，/／&＆]/g, ""); // 比較用に空白と区切り記号を除去

  return normalizedTargets.some( // いずれかの候補が含まれていれば true
    (target) => combinedText.includes(target) || titleText.includes(target)
  );
}

// タイトルから巻数番号（例: "... 10" や "第2巻" や "(34)"）を数値として取り出す（なければ null）
function extractVolumeNumber(title) {
  const normalized = normalizeDisplayTitle(title); // 全角数字やカッコをまず半角に揃える
  const match = normalized.match(/(?:第?\s*(\d+)\s*(?:巻|話|集|部)|\(\s*(\d+)\s*\)|(?:\s+|#)(\d+))\s*$/); // 末尾付近の巻数数字を抽出
  const rawNum = match ? (match[1] || match[2] || match[3]) : null; // 一致した数字グループを取り出す
  return rawNum ? Number(rawNum) : null; // 数値化して返す（なければ null）
}

// タイトルから巻数・版表記・サブタイトルなどを外して「シリーズ名」を作る関数（期・クールは保持）
function extractSeriesKey(title) {
  const cleaned = normalizeDisplayTitle(title) // 全角半角・カッコを整える
    .replace(/[~〜～—–－:：].*$/g, " ") // サブタイトル区切り以降を削る
    .replace(/\[[^\]]*\]|【[^】]*】|\([^)]*\)/g, " ") // 括弧書きの版情報や巻数表記を空白に置換
    .replace(/(?:第?\s*\d+\s*(?:巻|話|集|部)|#?\s*\d+|カラー版|分冊版|合本版|特装版|限定版|新装版|完全版|文庫版|電子版|お試し版|上巻|中巻|下巻)/gi, " ") // 書籍の巻数や版種別を表す語句を空白に置換
    .replace(/\s+\d+$/g, " ") // タイトル末尾に単独で付く巻数数字を削る
    .replace(/[【】［］（）()「」『』・：:！!？?]/g, " ") // 残った記号類を空白に置換
    .replace(/\s+/g, " ") // 連続する空白を1つにまとめる
    .trim(); // 前後の空白を削除

  return cleaned || normalizeDisplayTitle(title); // 空になってしまった場合は正規化済みの元タイトルを返す
}

// アイテムを識別するためのキー文字列を作る関数（オリジン判定との照合に使用）
function buildItemIdentityKey(item) {
  return `${item.year ?? "unknown"}|${normalizeDisplayTitle(item.title)}|${item.metaLabel || ""}`; // 年・正規化タイトル・メタ情報を連結して識別キーを作成
}

// ==========================================
// 4. ソート・シリーズまとめ・最古（オリジン）判定
// ==========================================
// アイテム配列を「年が新しい順」に並び替える関数（まとめない列用）
function sortByYearDesc(items) {
  return [...items].sort((a, b) => { // 元配列を壊さずにソート
    if (a.year === null && b.year === null) return 0; // 両方年不明なら同順
    if (a.year === null) return 1; // a が年不明なら後ろへ
    if (b.year === null) return -1; // b が年不明なら後ろへ
    return b.year - a.year; // 新しい年を先頭に降順ソート
  });
}

// グループ内のエントリを「年が新しい順 → 同じ年なら巻数の降順（10→1）」に並び替える関数
function sortEntriesDescWithVolume(entries) {
  return [...entries].sort((a, b) => { // 元配列を壊さずにソート
    if (a.year === null && b.year === null) return 0; // 両方年不明なら同順
    if (a.year === null) return 1; // a が年不明なら後ろへ
    if (b.year === null) return -1; // b が年不明なら後ろへ
    if (a.year !== b.year) { // 出版年・公開年が違う場合は
      return b.year - a.year; // 新しい年を先頭に降順ソート
    }
    const volA = extractVolumeNumber(a.title); // a の巻数番号を取得
    const volB = extractVolumeNumber(b.title); // b の巻数番号を取得
    if (volA === null && volB === null) return normalizeDisplayTitle(b.title).localeCompare(normalizeDisplayTitle(a.title), "ja"); // 巻数がなければタイトル降順
    if (volA === null) return 1; // 巻数なしは後ろへ
    if (volB === null) return -1; // 巻数なしは後ろへ
    return volB - volA; // 同じ年同士なら巻数が大きい順（降順）に並べる
  });
}

// アイテム配列をシリーズごとに1グループへまとめる関数
function groupItemsBySeries(items) {
  const map = new Map(); // シリーズキーをキーにしてグループを管理するMap

  items.forEach((item) => { // 各アイテムをシリーズグループへ振り分け
    const key = extractSeriesKey(item.title); // シリーズ名（グルーピングキー）を取得
    if (!map.has(key)) { // まだそのシリーズグループが無ければ新規作成
      map.set(key, { // グループオブジェクトを初期化
        seriesTitle: key, // カードの見出しに使うシリーズ名
        year: item.year, // 代表年（あとでグループ内の最大年に更新）
        thumbnail: item.thumbnail || "", // 代表サムネイル
        authorsSet: new Set(), // シリーズ内の著者名を重複なしでためる Set
        entries: [], // このシリーズに属するアイテム一覧
      }); // グループ初期化終了
    }

    const group = map.get(key); // 該当グループを取得
    group.entries.push(item); // アイテムを追加

    if (Array.isArray(item.authors)) { // 著者配列があればグループ全体に集約
      item.authors.forEach((authorName) => { // 各著者名をループ処理
        const trimmed = String(authorName || "").trim(); // 前後の空白を削除
        if (trimmed && trimmed !== "著者不明") { // 有効な著者名なら Set に追加
          group.authorsSet.add(trimmed); // 重複を自動で除外して登録
        }
      }); // 著者ループ終了
    }

    if (item.year !== null && (group.year === null || item.year > group.year)) { // より新しい年があれば代表年を更新
      group.year = item.year; // 最新年をセット
    }
    if (!group.thumbnail && item.thumbnail) { // 代表サムネイルが未設定なら補完
      group.thumbnail = item.thumbnail; // サムネイルを設定
    }
  }); // forEach 終了

  return Array.from(map.values()).map((group) => { // 各グループ内のアイテムを「年新しい順・巻数降順」に並び替え
    const sortedEntries = sortEntriesDescWithVolume(group.entries); // グループ内ソートを実行
    const latestItem = sortedEntries[0] || {}; // 最新アイテムを取得
    const authors = Array.from(group.authorsSet); // Set を配列に変換
    return { // 1カード描画用のデータに変換
      title: group.seriesTitle, // シリーズ名
      authors, // シリーズ全体の著者名配列
      year: group.year, // 代表年（列全体のソート用）
      yearLabel: group.year ? `${group.year}年` : "年不明", // バッジ表示ラベル
      thumbnail: latestItem.thumbnail || group.thumbnail || "", // 最新アイテム優先でサムネイルを設定
      count: sortedEntries.length, // まとめた件数
      entries: sortedEntries, // グループ内の全アイテム
    }; // 変換オブジェクト終了
  }); // map 終了
}

// シリーズグループ配列を「新しい順（代表年が大きい順）」に並び替える関数
function sortSeriesDesc(seriesList) {
  return [...seriesList].sort((a, b) => { // 元配列を壊さずにソート
    if (a.year === null && b.year === null) return 0; // 両方年不明なら同順
    if (a.year === null) return 1; // a が年不明なら後ろへ
    if (b.year === null) return -1; // b が年不明なら後ろへ
    return b.year - a.year; // 新しい年を先頭に降順ソート
  });
}

// 本・映画・アニメの全アイテムから「最も古い年（オリジン候補）」を探す関数
function findOriginCandidates(books, movies, animeList, authorQuery = "") {
  const taggedItems = [ // どのメディア列由来かを付けて1つにまとめる
    ...(books || []).map((item) => ({ ...item, mediaLabel: "本", mediaPriority: 1 })), // 本（優先度1）
    ...(movies || []).map((item) => ({ ...item, mediaLabel: "映画", mediaPriority: 2 })), // 映画（優先度2）
    ...(animeList || []).map((item) => ({ ...item, mediaLabel: "アニメ", mediaPriority: 3 })), // アニメ（優先度3）
  ].filter((item) => item.year !== null); // 年が判明しているものだけを対象にする

  if (taggedItems.length === 0) { // 年がわかるアイテムが1件もなければ
    return { oldestYear: null, items: [] }; // 空の結果を返す
  }

  const authorMatchedItems = authorQuery // 著者名が指定されている場合、一致するものを優先候補として抽出
    ? taggedItems.filter((item) => matchesAuthorQuery(item, authorQuery))
    : []; // 著者名未指定時は空配列
  const pool = authorMatchedItems.length > 0 ? authorMatchedItems : taggedItems; // 著者一致があればそれを優先プールにし、なければ全体を使う

  let oldestYear = pool[0].year; // 暫定の最古年をセット
  pool.forEach((item) => { // プール内を走査して最小年（＝最も古い年）を探す
    if (item.year < oldestYear) { // より古い年が見つかったら
      oldestYear = item.year; // 最古年を更新
    }
  }); // ループ終了

  const earliestItems = pool // 最古年に該当するアイテムを抽出
    .filter((item) => item.year === oldestYear) // 最小年と一致するものだけ残す
    .sort((a, b) => a.mediaPriority - b.mediaPriority); // 同年なら「本 → 映画 → アニメ」の順で並べる

  return { oldestYear, items: earliestItems }; // 最古年と該当アイテム一覧を返す
}

// ==========================================
// 5. 各メディアのAPI検索（多言語・表記ゆれ強化）
// ==========================================
async function searchBooks(query, author = "") {
  const cleanQuery = String(query || "").trim(); // 作品名を取得
  const authorVariants = expandAuthorVariants(author); // 著者名の表記候補を展開

  const fetchVolumes = async (langRestrict) => { // 指定の言語制限で Google Books を検索する内部関数
    const qParts = []; // クエリ部品をまとめる配列
    if (cleanQuery) qParts.push(`intitle:${cleanQuery}`); // タイトル検索条件を追加
    if (authorVariants.length > 0) { // 著者名指定がある場合は候補を OR でつなぐ
      const authorClause = authorVariants
        .map((v) => `inauthor:"${v}"`)
        .join(" OR "); // 複数表記のいずれかに一致させる
      qParts.push(`(${authorClause})`); // 著者条件を追加
    }

    const url = new URL("https://www.googleapis.com/books/v1/volumes"); // Google Books検索URLを作成
    url.searchParams.set("q", qParts.join(" ") || cleanQuery); // 組み立てた検索クエリを設定
    url.searchParams.set("maxResults", "20"); // 最大20件取得
    if (langRestrict) { // 言語制限を指定する場合のみ付与
      url.searchParams.set("langRestrict", langRestrict); // 言語コードを設定
    }
    if (GOOGLE_BOOKS_API_KEY && GOOGLE_BOOKS_API_KEY !== "xxxx") { // 有効なAPIキーが設定されていれば
      url.searchParams.set("key", GOOGLE_BOOKS_API_KEY); // キーをクエリに追加
    }

    const res = await fetch(url.toString()); // Google Booksへリクエスト送信
    if (!res.ok) { // HTTPステータスが200番台以外なら
      throw new Error(`Google Books API エラー: HTTP ${res.status}`); // エラーを投げる
    }

    const data = await res.json(); // JSONをオブジェクトに変換
    return data.items ?? []; // 書籍配列を返す
  };

  let rawItems = await fetchVolumes("ja"); // まずは日本語書籍を優先検索
  if (rawItems.length < 5 && cleanQuery) { // 日本語限定でヒットが少ないときは言語制限なしで補完検索
    const fallbackItems = await fetchVolumes(""); // 全言語対象で再検索
    const seenIds = new Set(rawItems.map((it) => it.id)); // 重複排除用のID集合
    fallbackItems.forEach((it) => { // 未取得のアイテムだけをマージ
      if (!seenIds.has(it.id)) { // まだ追加されていなければ
        seenIds.add(it.id); // IDを記録
        rawItems.push(it); // 結果に追加
      }
    });
  }

  const mapped = rawItems.map((item) => { // 共通カード形式に変換
    const info = item.volumeInfo || {}; // 書誌情報本体を取得
    const year = extractYear(info.publishedDate); // 出版年を数値で取得
    const authors = info.authors || ["著者不明"]; // 著者配列を保持
    const publisher = info.publisher || "出版社不明"; // 出版社名
    const pubDate = info.publishedDate || "出版日不明"; // 出版日文字列
    const rawThumb =
      (info.imageLinks && (info.imageLinks.thumbnail || info.imageLinks.smallThumbnail)) || ""; // 書影URLを取得

    return { // 書籍カード用オブジェクトを返す
      title: info.title || "タイトル不明", // 書名
      authors, // 著者名配列
      year, // 出版年（ソート用）
      yearLabel: year ? `${year}年` : "年不明", // バッジ表示ラベル
      thumbnail: rawThumb ? rawThumb.replace(/^http:/, "https:") : "", // https化した書影URL
      metaLabel: `著者: ${authors.join(", ")} / ${publisher} (${pubDate})`, // メタ情報
      overview: stripHtmlTags(info.description), // 概要テキスト
    }; // オブジェクト定義終了
  }); // map 処理終了

  if (authorVariants.length > 0) { // 著者名が指定されている場合
    const matched = mapped.filter((b) => matchesAuthorQuery(b, author)); // 著者名一致を抽出
    return matched.length > 0 ? matched : mapped; // 一致があれば絞り込み、なければ全件を残す
  }

  return mapped; // 整形済みの書籍配列を返す
}

async function searchMovies(query, author = "") {
  if (!TMDB_API_KEY || TMDB_API_KEY === "YOUR_TMDB_API_KEY" || TMDB_API_KEY === "xxxx") { // APIキー未設定チェック
    throw new Error("TMDB_API_KEY を正しく設定してください。"); // エラーを投げる
  }

  const cleanQuery = String(query || "").trim(); // 前後の空白を削除
  if (!cleanQuery) { // 検索語が空なら
    return []; // 空配列を返す
  }

  const fetchByLang = async (lang) => { // 指定言語（ja-JP / en-US）で TMDb を検索する内部関数
    const url = new URL("https://api.themoviedb.org/3/search/movie"); // TMDb映画検索URLを作成
    url.searchParams.set("api_key", TMDB_API_KEY); // APIキーを設定
    url.searchParams.set("query", cleanQuery); // 検索キーワードを設定
    url.searchParams.set("language", lang); // 検索言語を設定
    url.searchParams.set("include_adult", "false"); // アダルト除外を設定

    const res = await fetch(url.toString()); // TMDbへリクエスト送信
    if (!res.ok) { // HTTPステータスが200番台以外なら
      throw new Error(`TMDb API エラー: HTTP ${res.status}`); // エラーを投げる
    }

    const data = await res.json(); // JSONをオブジェクトに変換
    return data.results ?? []; // 映画配列を返す
  };

  const settled = await Promise.allSettled([fetchByLang("ja-JP"), fetchByLang("en-US")]); // 邦題・英題両方で並列取得
  const mergedMap = new Map(); // 映画IDで重複をまとめる Map

  settled.forEach((result) => { // 各言語の取得結果をマージ
    if (result.status !== "fulfilled") return; // 失敗した側はスキップ
    result.value.forEach((movie) => { // 映画配列を走査
      if (!mergedMap.has(movie.id)) { // まだ未登録の映画IDなら追加
        mergedMap.set(movie.id, movie); // 登録
      } else { // すでに登録済みなら欠損フィールドを補完
        const prev = mergedMap.get(movie.id); // 既存データを取得
        mergedMap.set(movie.id, { // 補完して更新
          ...prev,
          title: prev.title || movie.title, // タイトル補完
          poster_path: prev.poster_path || movie.poster_path, // ポスター画像補完
          overview: prev.overview || movie.overview, // あらすじ補完
        });
      }
    });
  });

  if (mergedMap.size === 0 && settled[0].status === "rejected" && settled[1].status === "rejected") { // 両言語とも失敗した場合はエラーを投げる
    throw settled[0].reason; // 最初のエラー理由を投げる
  }

  const mapped = Array.from(mergedMap.values()).map((movie) => { // 共通カード形式に変換
    const year = extractYear(movie.release_date); // 公開年を数値で取得
    return { // 映画カード用オブジェクトを返す
      title: movie.title || movie.original_title || "タイトル不明", // 映画タイトル（邦題優先・なければ原題）
      year, // 公開年（ソート用）
      yearLabel: year ? `${year}年` : "年不明", // バッジ表示ラベル
      thumbnail: movie.poster_path ? `https://image.tmdb.org/t/p/w154${movie.poster_path}` : "", // ポスター画像URL
      metaLabel: `公開日: ${movie.release_date || "不明"} / 原題: ${movie.original_title || "-"}`, // メタ情報
      overview: stripHtmlTags(movie.overview), // あらすじ
    }; // オブジェクト定義終了
  }); // map 処理終了

  if (!author || !author.trim()) return mapped; // 著者名指定がなければそのまま返す
  const matched = mapped.filter((m) => matchesAuthorQuery(m, author)); // 著者名に一致・言及があるものを抽出
  return matched.length > 0 ? matched : mapped; // 一致があれば絞り込み、なければ全件を残して取りこぼしを防ぐ
}

async function searchAnime(query, author = "") {
  const cleanQuery = String(query || "").trim(); // 前後の空白を削除
  if (!cleanQuery) { // 検索語が空なら
    return []; // 空配列を返す
  }

  const graphqlQuery = `
    query ($search: String) {
      Page(page: 1, perPage: 20) {
        media(search: $search, type: ANIME, sort: START_DATE_DESC) {
          id
          format
          startDate {
            year
          }
          title {
            native
            romaji
            english
          }
          description(asHtml: false)
        }
      }
    }
  `; // AniListからアニメ情報を取得するGraphQLクエリ

  const res = await fetch("https://graphql.anilist.co", { // AniListへPOST送信
    method: "POST", // POSTメソッドを指定
    headers: { // リクエストヘッダー
      "Content-Type": "application/json", // JSON形式で送信
      Accept: "application/json", // JSON形式で受信
    }, // headers 終了
    body: JSON.stringify({ // クエリと変数をJSON文字列化
      query: graphqlQuery, // GraphQLクエリ
      variables: { search: cleanQuery }, // 検索キーワード
    }), // body 終了
  }); // fetch 終了

  if (!res.ok) { // HTTPステータスが200番台以外なら
    const bodyText = await res.text().catch(() => ""); // レスポンス本文があれば取得
    throw new Error(`AniList API エラー: HTTP ${res.status} ${bodyText.slice(0, 120)}`); // エラーを投げる
  }

  const data = await res.json(); // レスポンスJSONをオブジェクト化
  if (data.errors && data.errors.length > 0) { // GraphQLエラーが含まれていれば
    throw new Error(`AniList GraphQL エラー: ${data.errors[0].message}`); // エラーを投げる
  }

  const mediaList = data?.data?.Page?.media ?? []; // アニメ配列を取得
  const normQuery = normalizeDisplayTitle(cleanQuery) // 比較用にクエリを正規化
    .toLowerCase() // 小文字化
    .replace(/[\s・･:：]/g, ""); // 空白や区切り記号を除去

  const mapped = mediaList.map((m) => { // 共通カード形式に変換
    const nativeTitle = String(m.title?.native || "").trim(); // 邦題（native）
    const englishTitle = String(m.title?.english || "").trim(); // 英題（english）
    const romajiTitle = String(m.title?.romaji || "").trim(); // ローマ字題（romaji）
    const displayTitle = nativeTitle || englishTitle || romajiTitle || "タイトル不明"; // メイン表示タイトル（邦題優先）
    const subParts = [englishTitle, romajiTitle].filter( // サブ表示用の英題・ローマ字題
      (t) => t && normalizeDisplayTitle(t).toLowerCase() !== normalizeDisplayTitle(displayTitle).toLowerCase()
    ); // メイン表示と異なる別題を抽出
    const year = m.startDate?.year ? Number(m.startDate.year) : null; // 開始年を数値で取得

    const allTitleNorm = [nativeTitle, englishTitle, romajiTitle] // 全言語タイトルを正規化して結合
      .map((t) => normalizeDisplayTitle(t).toLowerCase().replace(/[\s・･:：]/g, ""))
      .join(" "); // スペース区切りで結合

    return { // アニメカード用オブジェクトを返す
      title: displayTitle, // アニメタイトル
      year, // 開始年（ソート用）
      yearLabel: year ? `${year}年` : "年不明", // バッジ表示ラベル
      thumbnail: "", // サムネイルなし
      metaLabel: `開始年: ${year || "不明"} / 形式: ${m.format || "-"}${subParts.length > 0 ? ` / 英・他題: ${subParts.join(" / ")}` : ""}`, // メタ情報
      overview: stripHtmlTags(m.description), // HTMLタグ除去済みのあらすじ
      _titleMatched: normQuery ? allTitleNorm.includes(normQuery) : true, // 邦題・英題・ローマ字のいずれかに一致したか
    }; // オブジェクト定義終了
  }); // map 処理終了

  const titleFiltered = mapped.filter((item) => item._titleMatched); // タイトル一致があれば優先採用
  const baseList = titleFiltered.length > 0 ? titleFiltered : mapped; // 該当なしの場合は全件を維持

  if (!author || !author.trim()) return baseList; // 著者名指定がなければそのまま返す
  const matched = baseList.filter((a) => matchesAuthorQuery(a, author)); // 著者名に一致・言及があるものを抽出
  return matched.length > 0 ? matched : baseList; // 一致があれば絞り込み、なければ全件を残して取りこぼしを防ぐ
}

// ==========================================
// 6. 列ごとの描画処理
// ==========================================
// 単一アイテム（まとめない列用）を1カードとして描画する補助関数（「原作かも」バッジ対応）
function renderSingleItemCard(containerEl, item, originKeys = new Set()) {
  const badgeClass = item.year === null ? "year-badge unknown" : "year-badge"; // 年不明かどうかでバッジ色を変える
  const isOrigin = originKeys.has(buildItemIdentityKey(item)); // このアイテムが最古（オリジン）候補に含まれるか判定
  const card = document.createElement("div"); // カード用 div 要素を生成
  card.className = "card"; // カードクラスを付与
  card.innerHTML = `
    <div class="item-row">
      ${item.thumbnail ? `<img src="${escapeHtml(item.thumbnail)}" alt="${escapeHtml(item.title)}" />` : ""}
      <div>
        <strong>${escapeHtml(normalizeDisplayTitle(item.title))}</strong>
        <span class="${badgeClass}">${escapeHtml(item.yearLabel)}</span>
        ${isOrigin ? `<span class="origin-badge">原作かも</span>` : ""}
        ${item.metaLabel ? `<div class="meta">${escapeHtml(item.metaLabel)}</div>` : ""}
        ${item.overview ? `<div class="overview">${escapeHtml(item.overview.slice(0, 80))}${item.overview.length > 80 ? "…" : ""}</div>` : ""}
      </div>
    </div>
  `; // サムネイル・タイトル・年バッジ・「原作かも」バッジ・メタ情報・概要（最大80文字）を組み立て
  containerEl.appendChild(card); // 該当する列に追加
}

// 列ごとの描画処理（groupSeries が true ならシリーズまとめ、false なら1件ずつ新しい順に表示）
function renderColumn(containerEl, items, emptyMessage, { groupSeries = true, originKeys = new Set() } = {}) {
  containerEl.innerHTML = ""; // 前回の表示内容をクリア

  if (!items || items.length === 0) { // 表示件数が0件のとき
    containerEl.innerHTML = `<div class="card">${escapeHtml(emptyMessage)}</div>`; // 0件メッセージを表示
    return; // ここで終了
  }

  if (!groupSeries) { // シリーズまとめを行わない列（アニメ・映画など）の場合
    const sortedItems = sortByYearDesc(items); // 新しい順に並び替え
    sortedItems.forEach((item) => renderSingleItemCard(containerEl, item, originKeys)); // 1件ずつカード描画
    return; // ここで終了
  }

  const seriesList = sortSeriesDesc(groupItemsBySeries(items)); // シリーズごとにまとめ、新しい順に並べる

  seriesList.forEach((series) => { // 1シリーズ＝1カードとして描画
    const badgeClass = series.year === null ? "year-badge unknown" : "year-badge"; // 年不明かどうかでバッジ色を変える
    const hasOriginEntry = Array.isArray(series.entries) && series.entries.some((entry) => originKeys.has(buildItemIdentityKey(entry))); // シリーズ内に最古（オリジン）候補が含まれるか判定
    const authorLine = Array.isArray(series.authors) && series.authors.length > 0 // 著者情報があれば表示用文字列を作成
      ? `著者: ${series.authors.join(", ")}`
      : ""; // 著者情報がない場合は空文字
    const previewEntries = series.entries.slice(0, 3); // カード内にまず表示する最新3件
    const hiddenEntries = series.entries.slice(3); // 4件目以降の折りたたみ対象

    const formatEntryHtml = (entry) => { // 各明細行のHTMLを組み立てる補助関数
      const entryAuthors = Array.isArray(entry.authors) && entry.authors.length > 0 // エントリ単位の著者名を取得
        ? entry.authors.join(", ")
        : "";
      const showEntryAuthor = entryAuthors && entryAuthors !== series.authors?.join(", "); // シリーズ全体と違う著者表記のときだけ個別に補足
      const entryIsOrigin = originKeys.has(buildItemIdentityKey(entry)); // この巻・エントリ自体が最古候補か判定
      return `<li><span class="entry-year">${escapeHtml(entry.yearLabel)}</span> ${escapeHtml(normalizeDisplayTitle(entry.title))}${entryIsOrigin ? ` <span class="origin-badge mini">原作かも</span>` : ""}${showEntryAuthor ? ` <span class="entry-author">(${escapeHtml(entryAuthors)})</span>` : ""}</li>`;
    }; // 明細行HTML生成関数終了

    const entriesHtml = previewEntries.map(formatEntryHtml).join(""); // 最新3件のリストHTMLを生成
    const hiddenHtml = hiddenEntries.map(formatEntryHtml).join(""); // 4件目以降のリストHTMLを生成

    const card = document.createElement("div"); // カード用 div 要素を生成
    card.className = "card"; // カードクラスを付与
    card.innerHTML = `
      <div class="item-row">
        ${series.thumbnail ? `<img src="${escapeHtml(series.thumbnail)}" alt="${escapeHtml(series.title)}" />` : ""}
        <div>
          <strong>${escapeHtml(series.title)}</strong>
          <span class="${badgeClass}">${escapeHtml(series.yearLabel)}</span>
          <span class="count-badge">${escapeHtml(String(series.count))}件</span>
          ${hasOriginEntry ? `<span class="origin-badge">原作かも</span>` : ""}
          ${authorLine ? `<div class="meta author-line">${escapeHtml(authorLine)}</div>` : ""}
          <ul class="series-list">${entriesHtml}</ul>
          ${hiddenEntries.length > 0 ? `<details class="more-entries"><summary>ほか ${escapeHtml(String(hiddenEntries.length))} 件を見る</summary><ul class="series-list">${hiddenHtml}</ul></details>` : ""}
        </div>
      </div>
    `; // サムネイル・シリーズ名・年バッジ・件数バッジ・「原作かも」バッジ・著者名・収録リストを組み立て
    containerEl.appendChild(card); // 該当する列に追加
  });
}

function renderColumnError(containerEl, errorMessage) {
  containerEl.innerHTML = `<div class="card">エラー: ${escapeHtml(errorMessage)}</div>`; // 列内にエラーメッセージを表示
}

// ==========================================
// 7. 検索フォーム送信時の処理
// ==========================================
searchForm.addEventListener("submit", async (e) => { // フォーム送信イベント
  e.preventDefault(); // ページ再読み込みを防止
  const query = queryInput.value.trim(); // 作品名を取得して前後空白を削除
  const author = authorInput ? authorInput.value.trim() : ""; // 著者名を取得して前後空白を削除
  if (!query) return; // 作品名が空なら何もしない

  const authorText = author ? ` / 著者: 「${author}」` : ""; // 著者名指定があるときの表示用文言
  statusEl.textContent = `「${query}」${authorText}で本・映画・アニメを検索中...`; // 検索中メッセージを表示
  bookListEl.innerHTML = '<div class="card">検索中...</div>'; // 本列にローディング表示
  movieListEl.innerHTML = '<div class="card">検索中...</div>'; // 映画列にローディング表示
  animeListEl.innerHTML = '<div class="card">検索中...</div>'; // アニメ列にローディング表示

  const [bookResult, movieResult, animeResult] = await Promise.allSettled([ // 3つのAPIを同時に呼び出す
    searchBooks(query, author), // 本を検索
    searchMovies(query, author), // 映画を検索
    searchAnime(query, author), // アニメを検索
  ]); // allSettled 終了

  const counts = []; // ステータス表示用の件数メモ
  const books = bookResult.status === "fulfilled" ? bookResult.value : []; // 成功した本の配列を取得
  const movies = movieResult.status === "fulfilled" ? movieResult.value : []; // 成功した映画の配列を取得
  const animeList = animeResult.status === "fulfilled" ? animeResult.value : []; // 成功したアニメの配列を取得

  const hasAuthorFilter = Boolean(author && author.trim()); // 著者名が入力されているかどうかを判定
  const origin = hasAuthorFilter // 著者名指定がある場合のみ最古（オリジン候補）を算出
    ? findOriginCandidates(books, movies, animeList, author)
    : { oldestYear: null, items: [] }; // 著者名未指定時はオリジン判定を行わない
  const originKeys = hasAuthorFilter // 著者名指定時のみキー集合を作成し、未指定時は空の Set にする
    ? new Set(origin.items.map((item) => buildItemIdentityKey(item)))
    : new Set();

  if (bookResult.status === "fulfilled") { // 本検索が成功した場合
    renderColumn(bookListEl, books, "該当する本が見つかりませんでした。", { groupSeries: true, originKeys }); // 「原作かも」バッジ付きで本列を描画
    counts.push(`本: ${books.length}件`); // 本の件数を記録
  } else { // 本検索が失敗した場合
    renderColumnError(bookListEl, bookResult.reason.message); // 本列にエラー表示
    counts.push("本: エラー"); // エラーを記録
  }

  if (movieResult.status === "fulfilled") { // 映画検索が成功した場合
    renderColumn(movieListEl, movies, "該当する映画が見つかりませんでした。", { groupSeries: false, originKeys }); // 「原作かも」バッジ付きで映画列を描画
    counts.push(`映画: ${movies.length}件`); // 映画の件数を記録
  } else { // 映画検索が失敗した場合
    renderColumnError(movieListEl, movieResult.reason.message); // 映画列にエラー表示
    counts.push("映画: エラー"); // エラーを記録
  }

  if (animeResult.status === "fulfilled") { // アニメ検索が成功した場合
    renderColumn(animeListEl, animeList, "該当するアニメが見つかりませんでした。", { groupSeries: false, originKeys }); // 「原作かも」バッジ付きでアニメ列を描画
    counts.push(`アニメ: ${animeList.length}件`); // アニメの件数を記録
  } else { // アニメ検索が失敗した場合
    renderColumnError(animeListEl, animeResult.reason.message); // アニメ列にエラー表示
    counts.push("アニメ: エラー"); // エラーを記録
  }

  const originSummary =
    hasAuthorFilter && origin.oldestYear !== null && origin.items.length > 0 // 著者名指定時かつ最古候補があるときだけ表示
      ? ` ／ 最古候補（${origin.oldestYear}年）: ${origin.items[0].mediaLabel}「${normalizeDisplayTitle(origin.items[0].title)}」`
      : ""; // 著者名未指定時や該当なしの場合は空文字

  statusEl.textContent = `「${query}」${authorText}の検索結果（${counts.join(" / ")}）${originSummary} — 各列とも新しい順に表示しています。`; // 全体の検索結果をステータスに表示
});