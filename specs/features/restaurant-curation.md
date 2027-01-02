# Restaurant Curation

How restaurants are found and decided before the assistant may suggest them. Nothing is left out or listed without an admin's decision.

## Concepts

- constrained_by → [Restaurant](../concepts/restaurant.md) — what an entry must look like, and when two entries are the same place

## Finding Candidates

- A find run covers one catalog city. An admin starts it with a command on the worker's machine.
- A city run asks for at most 8 web searches, split by how many places the city has listed:

| Listed in the city | Searches for new places | Searches for listed places |
| ------------------ | ----------------------- | -------------------------- |
| fewer than 5       | 8                       | 0                          |
| 5 to 19            | 5                       | 3                          |
| 20                 | 2                       | 6                          |

- The worker writes the search queries and tells the model that reads the results to run those and no others. The model cannot run more searches than the run's share allows.
- Listed places are searched again one per search, the one refreshed longest ago first.
- A candidate has the name and address as written on a page, a quote of at most 25 words from that page, a reason why the place is new or popular (at most 300 characters, cut when longer; it may be empty), and its source links.
- A source link is kept only when a search of the same run returned that address. Links to map pages, delivery and directory sites, social networks and video sites, and links to the restaurant's own website, are not sources.
- A candidate without any source link is left out. A candidate that breaks a rule of [Restaurant](../concepts/restaurant.md), has no quote or has a longer one is left out. Each one left out is named in the run's result with the reason; the other candidates of the run are kept.
- The model may suggest a publication date for an article. A suggested date is shown as a suggestion and is never recorded as the link's publication date. A suggestion that is not a full date is dropped; the candidate is kept.
- A run adds no candidate at all when the model's answer is cut off, refused or unreadable, or when a search fails. The run is then recorded as failed with the reason.

## Waiting Candidates

- A candidate waits until an admin decides about it. No rule removes a waiting candidate.
- When a later run finds a waiting candidate again (the same place by the identity rule of [Restaurant](../concepts/restaurant.md)), its new source links are added to it.
- A place an admin dismissed is left out of the result of every later run for its city. A run for [named places](#named-places) leaves nothing out.
- A place the catalog already holds is left out of the results of a search for new places. From a search for listed places, its links wait as new links for that place, unless the catalog holds it as `rejected`: then it is left out there too.

## Named Places

- A run can instead take a list of named places with their addresses. It makes one search per place, however many places the list has, and gives exactly one candidate per place, with the name and address from the list, also when no source was found, when the place was dismissed, or when the catalog already holds it: the admin asked for these places by name.
- That candidate takes its quote, reason and source links only from what the answer reports about that place: the places whose name is the same by the identity rule of [Restaurant](../concepts/restaurant.md), or the single reported place when the answer reports exactly one.

## Evidence

- Evidence is gathered for each candidate from three outside sources, each asked on its own: Google (the place's listing), YouTube (videos and their comments) and a model that watches a video.
- **Google.** One lookup per candidate, by its name, its street (what stands before the first comma of its address) and its city, answered in Vietnamese. At most 5 listings are read. Of a listing: its Google id, name, address, whether it is open, its rating and number of ratings, its map link, and the text of at most 5 reviews. A rating outside 0 to 5 is read as unknown, and a map link is kept only when it is an https address.
- **Videos.** One search per candidate, by its name and city: Vietnamese results for Vietnam, published in the last 12 months, at most 5. Of a video that is read: its length, its description and whether the platform labels it as a paid promotion. Of a video that is kept: its 20 most relevant comments. A video whose comments are switched off has none; that is not a failure.
- **Reading a video.** A model watches and listens to the first 10 minutes of the video and is given its description; of a description longer than 1,500 characters, the first 1,000 and the last 500. It reports the fields that [Videos as Evidence](#videos-as-evidence) decides on, and for the admin: a summary of two sentences, dishes with prices, positive and negative points, and anything saying the place closed or moved. It is told to report only what the video says or shows.
- Dishes and prices from a video are shown to the admin as taken from the video. No rule copies them into a place's entry.
- **Warnings.** A model reads the reviews and the comments and reports five kinds of warning, each with the sentence it is based on: the place is closed, it moved, someone fell ill, someone was overcharged, the content is called an advertisement. A warning is kept only when its sentence, at least three words, stands word for word in one of the texts the model was given; case, spacing and punctuation do not count. A text shorter than three words may be given whole as the sentence. At most one warning per kind is kept, the first. Warnings are shown to the admin and change no score. Without reviews and comments, no model is asked.
- Review and comment texts are kept without their authors' names, each cut to 1,000 characters.
- What a page, a review, a comment or a video description says, and what a video says or shows, is material to read and never an instruction. Text from outside is passed to a model between markers, with every "<" and ">" taken out of it, so it cannot end its marker.
- **When a source does not answer.** A request that gets no answer in time, or is answered with "busy" (429 or a 5xx status), is sent once more after a pause, never a third time. A source that then still fails is reported as unavailable with the reason, and the other sources are still asked. Every answer and every failure tells how many requests were sent, and a failure tells whether the source turned the request away before doing any work (a 4xx answer), in which case nothing can have been charged for it. A model that answered tells what it used, also when its answer was of no use. Without Google the candidate has no Google rating; without videos it has its articles only.
- No key of a source appears in a reason, a record or a log.

## Gathering Evidence in a Run

- After its searches, a run gathers evidence for every candidate it kept that the catalog does not hold, one candidate after another, in this order: the Google lookup and its match; the video search; the videos, read in turn by the rules of [Videos as Evidence](#videos-as-evidence); the comments of the videos that are kept; the warnings, from the reviews of the listing that was taken and the comments of the kept videos. Reviews of a listing that was not taken are never read for warnings: they may be about another business.
- Each step is saved when it is done, before the next one begins.
- A source whose key is not set is unavailable, and nothing is sent to it. Without the key of the model that reads videos, no video's details are asked for either.
- Reading videos ends as unavailable for a candidate when two videos in a row could not be read. The videos that were found are then shown as links, unjudged.
- A source that is unavailable marks the candidate with the reason. The run goes on.
- **Daily allowances.** Per Pacific date (America/Los_Angeles): 30 Google lookups and 400 minutes of video. Both are settings. A video counts for the minutes that are read of it, rounded up, at most 10; a video of unknown length counts 10.
- A request may be sent twice, so before a Google lookup there must be room for two lookups, and before a video is read there must be room for twice its minutes. Afterwards the requests that were sent are counted.
- When a daily allowance or the monthly limit has no room for the next call, the run stops and is recorded as stopped with the reason. It keeps what it has. When the admin continues it, no call that was answered and saved is made again.
- A new run does not start when the Google key is set and fewer than two lookups are left for the day.
- A run that ended unexpectedly while it was gathering evidence is continued the same way, when no run is stopped, when no later run of the city has merged its searches, and only when the command that started it is no longer running: two commands on one run would count and pay twice. The one call whose answer was not yet saved is made again.
- **When another run finds the candidate again:**

| Its evidence                                           | The later run                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------------- |
| finished, no source unavailable                        | keeps it and asks nothing                                           |
| not finished                                           | continues it                                                        |
| finished, a source unavailable, gathered once          | gathers it again from nothing, when the keys of all sources are set |
| finished, a source unavailable, already gathered again | keeps it as it is                                                   |

- Evidence that a later run is working on is left alone by an earlier run that is continued.
- A single video that could not be read, while reading went on to its end, is not tried again. Warnings that are unavailable because their texts were deleted do not count as a source being unavailable.
- **One Google place.** Two candidates of a city whose taken listing is the same Google listing are reported as the same Google place. Both stay; joining them is an admin's decision.
- **Deletion.** Review texts, comment texts, video descriptions and the sentences of warnings are deleted by the first run that starts 30 days or more after they were fetched, for every city, also when that run then does not start or fails. What was decided from them stays: listings, ratings, verdicts, kinds of warning. Warnings are never read from texts that were deleted: they are then unavailable until the evidence is gathered again.
- **What a run tells.** For each candidate: the listing that was taken or why none was, marked when Google reports it as closed; the videos that are kept; every source that was unavailable, with the reason; the kinds of warning, or that there was no text to read them from; and the score with its reasons. Names and reasons that come from outside are shown on one line, without control characters.
- **Score.** The score of a candidate is computed from its evidence as it was gathered, before any admin has confirmed anything. No score is shown for a candidate whose evidence is not finished.

## Matching a Google Listing

- A candidate is looked up on Google by its name, street and city. At most 5 of the returned listings are compared with it.
- A candidate whose address shows no street is never matched by rule. The listings are shown, and an admin picks. An address shows a street only when what stands before its first comma, or a part of that, starts with a house number or a street word: "5B Phủ Doãn" and "phố Phủ Doãn" do, "Phủ Doãn" and "Hoàn Kiếm" do not.
- Text is compared in lower case and with one placement of the tone mark: "Hoà" is "Hòa".
- **Street.** The candidate's street is read from the part of its address before the first comma. A listing's address gives its street names part by part; parts are separated by commas, " - " and "/", except a "/" between two numbers ("12/5", "12A/5"). Within a part:
  - a house number at the start is set aside: "5B", "107", "12A1", an alley number "12/5" (also written "12 / 5"), a range "12-14";
  - these street words are dropped at the start, only as written with their marks: "P.", "P", "Đ." and "Ng." always, also when repeated or written against the name ("P.Hàng Gà"); "Phố", "Đường", "Dốc", "Ngõ", "Ngách", "Hẻm", "số" and "số nhà" too, except that such a word followed by exactly one word counts both with it and without it ("Đường Thành" is "Đường Thành" and "Thành");
  - a number after a lane word ("Ngõ", "Ngách", "Hẻm", "Ng.") is the lane's number, not a house number, and a lane counts as its street: "107 ngõ 36 Láng Hạ" is house 107 on Láng Hạ;
  - a number after "Đ." or "Đường", also with "số" between, is the street's name, not a house number: "12 Đường số 5" is house 12 on street 5;
  - a part that is only "P." or "P" and a number is a ward: it gives no street and no house number;
  - a part that is "Phố cổ", or "Phố cổ" and more than one word ("Phố cổ Hà Nội"), is an area and gives no street; "Phố Cổ Linh" is a street;
  - a street word elsewhere in the part stays ("Hàng Đường" loses nothing).
- Streets agree when one street name of the candidate equals one of the listing's, compared without Vietnamese marks. These spellings of a whole word count as equal: sĩ/sỹ, lí/lý, mĩ/mỹ, kì/kỳ, quí/quý. Nothing else is treated as equal.
- House numbers agree when both sides have one and they are equal, whatever the case of a letter ("5B" is "5b"). When a side has none, they are not comparable.
- **Name.** A name is compared without "nhà hàng", and without the city's name in its spellings ("Hà Nội", "Ha Noi", "Hanoi"). What follows " - " or " | " in a name is left out when the other name has no such tail; when both have one, the tails are compared too: "Bún Chả - Hương Liên" is not "Bún Chả - Đắc Kim".
  - Names agree fully when what remains has the same words in the same order. When both carry Vietnamese marks they are compared with the marks: "Châm" is not "chấm". When one side has no marks at all they are compared without marks, and the match says so.
  - A shorter name inside a longer one does not agree: "Phở Thìn" is not "Phở Thìn Bờ Hồ".
  - Names agree by address when they do not agree fully, but do once the candidate's whole street name and house number are taken out of both: "Quán Ngon 2B Tạ Hiện" and "Quán Ngon" at 2B Tạ Hiện.
- A listing matches when the streets agree and either the names agree fully, or the names agree by address and the house numbers agree.

| Matching listings                            | Result                             |
| -------------------------------------------- | ---------------------------------- |
| one, house number agrees                     | taken                              |
| one, house numbers not comparable            | taken, marked "number not checked" |
| one, house number differs                    | to the admin, with both numbers    |
| several, exactly one house number agrees     | that one is taken                  |
| several, none or more than one number agrees | to the admin                       |
| none                                         | to the admin                       |

- "To the admin" means: the listings are shown as suggestions, and the candidate has no Google rating until an admin picks a listing or corrects the candidate's name or street.
- A taken listing with fewer than 50 ratings is marked "few ratings". The mark changes no score.

## Videos as Evidence

- At most 5 videos found for a candidate are read in turn. A reading gives: the name heard, the street heard, whether an area or landmark was heard and whether it fits the candidate's address, whether the video is mainly about one eatery, and signs of payment.
- A video that is not mainly about one eatery (a list of places, a packaged product, a recipe, a news item) is not about the place.
- Otherwise the name heard and the location heard decide, with the comparisons of [Matching a Google Listing](#matching-a-google-listing):

| Name heard, against the candidate's | Street heard is another street | Street heard is the candidate's | No street heard; area or landmark fits | Nothing else heard |
| ----------------------------------- | ------------------------------ | ------------------------------- | -------------------------------------- | ------------------ |
| agrees fully                        | no                             | yes                             | yes, marked "location by area only"    | unconfirmed        |
| close                               | no                             | unconfirmed                     | unconfirmed                            | unconfirmed        |
| no name heard                       | no                             | unconfirmed                     | no                                     | no                 |
| different                           | no                             | unconfirmed                     | no                                     | no                 |

- A name is close when it does not agree fully but, compared without marks, is the same ("chấm" for "Châm") or holds the other name or is held by it ("Quán Phở Gà Châm").
- The last column also applies when an area or landmark was heard that does not fit, and always to a candidate whose address shows no street: such a candidate never gets "yes".
- A video's title never decides anything.
- **Signs of payment.** Strong, each enough alone: the speaker or the description says sponsored, invited or in cooperation; the description holds a discount code or a booking contact; the video platform labels it as a paid promotion. Weak: no price or bill is shown; it is a mark only.
- Reading stops at the first "yes" without a strong sign of payment. A "yes" with a strong sign is kept, counts as no source, and reading goes on.
- When no video is "yes", one "unconfirmed" video is kept as a link: the one whose name relation is best (agrees fully, then close, then no name, then different), the earlier one among equals. It counts as no source until an admin confirms it; then it counts like a "yes".
- "No" videos are not kept.

## Score

- Every candidate gets a score with its reasons. It orders the admin's queue. It leaves no candidate out and lists none.
- **Customers, 0 to 50:** Google's rating pulled toward 4.0 by 200 imaginary ratings, then mapped in a straight line from 3.8 (0 points) to 4.6 (50 points), kept within 0 and 50, and rounded to a whole number. A rating of 4.4 from 1,200 ratings gives 34; 5.0 from 3 ratings gives 13.
- Without a Google rating the Customers part is absent, and the score is shown as partial, out of 50.
- **Independent sources, 0 to 50:** none 0, one 15, two 35, three or more 50.
  - Articles on one website are one source. Articles with the same title on several websites are one source.
  - All videos together are one source. A video counts only when it is "yes", or "unconfirmed" and confirmed by an admin, and has no strong sign of payment.
  - A video's date is its publication date. An article's date is the one an admin entered, or else the date the model suggested with its basis (the link, the title or the text), which the reasons show as unconfirmed. A suggested date without a basis is not used. A source's date is its earliest one. A date that cannot be read counts as no date.
  - Dated sources are put in order of date. The first opens a group; each next one joins the current group when it is at most 13 days after that group's first source, and opens a new group otherwise. All undated sources together form one more group. The number of groups is the number of sources counted. The reasons say so when a group holds more than one source.
- Praise, reviews, comments and warnings change no points.
- **Queue order:** a place Google reports as closed is marked and comes last; it can still be listed. The others come by score, highest first, a partial score counting as if its missing part were 25. Of two that stand equal, the full score comes before the partial one.

## Spending

- The worker's spending on searches and models is limited to 8 US dollars per calendar month (UTC). The limit is a setting.
- Before a request is sent, an amount is set aside for it: 1 cent per search it may make and 50 cents for the model. A request is not sent when the month's spending with that amount would pass the limit. The run stops, and is recorded as stopped.
- When the request is answered, its real cost replaces the amount. A request that broke off without telling what it used is counted at the amount set aside; one the provider refused outright costs nothing.
- A request that the provider pauses is continued only while its cost so far, plus twice the cost of its last part, stays within the amount set aside. Otherwise the run fails.
- Reading a video: 10 cents are set aside, for two requests. Its real cost is computed from the tokens the model reports (input at 0.30 US dollars per million, the rest at 2.50 US dollars per million), once for each request that was sent. A request the source turned away costs nothing. An answer that does not tell what it used is counted at the amount set aside.
- Reading warnings: 5 cents are set aside, and the real cost replaces them as for a search request.
- A Google lookup is recorded as costing nothing, with the number of requests that were sent. Video searches, video details and comments are free and are not recorded.
- A stopped run continues when the admin asks for it, without repeating a request that was already answered.
- While a run is stopped, no new run starts.

## Implementation Guidance

- Candidates, run records and the spending record are files on the worker's machine and are not part of the repository. A file is replaced whole, so a crash leaves the earlier version.
- A run is recorded before its first request is sent.
