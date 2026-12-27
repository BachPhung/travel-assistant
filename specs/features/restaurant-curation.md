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

## Spending

- The worker's spending on searches and models is limited to 8 US dollars per calendar month (UTC). The limit is a setting.
- Before a request is sent, an amount is set aside for it: 1 cent per search it may make and 50 cents for the model. A request is not sent when the month's spending with that amount would pass the limit. The run stops, and is recorded as stopped.
- When the request is answered, its real cost replaces the amount. A request that broke off without telling what it used is counted at the amount set aside; one the provider refused outright costs nothing.
- A request that the provider pauses is continued only while its cost so far, plus twice the cost of its last part, stays within the amount set aside. Otherwise the run fails.
- A stopped run continues when the admin asks for it, without repeating a request that was already answered.
- While a run is stopped, no new run starts.

## Implementation Guidance

- Candidates, run records and the spending record are files on the worker's machine and are not part of the repository. A file is replaced whole, so a crash leaves the earlier version.
- A run is recorded before its first request is sent.
