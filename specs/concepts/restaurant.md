# Restaurant

A place to eat in one city, kept in the restaurant catalog, apart from the travel guides.

## Identity
- A restaurant belongs to one catalog city. A catalog city is named by the key of its [travel guide](travel-guide.md) without `.md`, for example `vietnam_hanoi`.
- The catalog cities are Hanoi, Ho Chi Minh City, Da Nang, Ha Giang and Long Xuyen. Each is switched on or off, and starts switched off.
- Two entries are the same restaurant when city, name and address are equal after both texts are put in lower case, lose their Vietnamese diacritics (`đ` becomes `d`) and have every run of other characters than letters and digits replaced by one space. "Chả Cá Lã Vọng" and "cha ca la vong" are the same name. `ð` counts as `d`, and invisible formatting characters (soft hyphen, zero-width space) count as absent.
- An entry for a restaurant the catalog already holds adds its links to that restaurant and changes nothing else about it.

## Details
- Name: 1–120 characters. Address: 1–300 characters. Each holds at least one letter or digit.
- Area (at most 80 characters), dishes (at most 200) and note (at most 300) may be empty.
- These five texts hold no line break, no control or invisible formatting character and none of the characters `<`, `>`, `[`, `]`, and no space at either end or twice in a row. When a restaurant enters the catalog, the four characters and the invisible ones are removed and every run of spaces, line breaks and control characters becomes one space, before the lengths are checked.
- The opening date is optional, not before 1900-01-01 and never later than tomorrow's date in UTC.

## Status
- `pending`, `listed`, `rejected` or `unlisted`. A restaurant enters the catalog as `pending`.
- A `listed` restaurant has the date of its last check.
- A `rejected` restaurant has one reason: `duplicate`, `insufficient_evidence` or `unfit`. An `unlisted` one has one reason: `closed`, `retired`, `poor_reviews` or `other`. A `pending` or `listed` one has none.

## Links
- A link is an `article` or a `video`. Its address starts with `https://`, is at most 500 characters and holds no user name or password. Its host is a name with at least two parts whose last part starts with a letter, so never an IP address or `localhost`.
- A video link points to `tiktok.com`, `youtube.com`, `youtu.be`, `facebook.com`, `fb.watch` or `instagram.com`, or to a subdomain of one of them. An article link points to any other host.
- A restaurant holds each address once. The part after `#` and the parameters `utm_*`, `fbclid` and `gclid` are not part of an address.
- A link's website is the last two parts of its host name, or the last three when the last part has two letters and the part before it is `com`, `net`, `org`, `edu`, `gov`, `co`, `ac`, `info` or `biz` (`tuoitre.com.vn`). `dulich.vnexpress.net` and `vnexpress.net` are one website.
- A link may carry its publication date, not before 1900-01-01 and never later than tomorrow's date in UTC. When a restaurant receives an address it already holds, the earlier of the two dates is kept.
- A link that a `listed` restaurant did not hold yet is recorded when it is added: who added it, when, and its address.

## Records
- A restaurant keeps who proposed it, and a link who added it. Neither is empty.
- A recorded decision is about exactly one restaurant or exactly one catalog city, and the catalog holds that restaurant or city.
- A recorded decision keeps who decided (never empty), when, and its action as a code: 1–40 characters, each a lower-case letter `a`–`z` or `_`, for example `add_link`.
- A decision's reason, when it has one, is such a code too. Any other text of a decision, such as the address of an added link, is kept apart from the reason and is at most 500 characters.
- A catalog city whose key changes keeps its restaurants and its recorded decisions.
