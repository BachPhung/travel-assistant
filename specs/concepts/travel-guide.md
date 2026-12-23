# Travel Guide

A markdown document describing one city; the guides are the only knowledge the assistant answers from.

## Identity
- A guide is identified by its key, its path inside the docs store, for example `finland_tampere.md`. Two keys are two guides, even with the same content.
- The file name has the form `<country>_<city>.md`, words in a name joined by `-` (`vietnam_ho-chi-minh-city.md`). It sets the guide's country and city.
- The guide's title is its first `# ` heading; a guide without one is titled by its file name.

## Passages
- A guide is searched in passages of at most 800 characters; consecutive passages share 100 characters.
- Every passage starts with its guide's title in square brackets, so a passage retrieved alone still names its city.
- A passage carries its guide's key, title, country and city.

## Version
- A guide's version is the SHA-256 of its text, and, for a guide with images, of the media version and of each referenced image's key and content hash.
- Ingesting the same version again changes nothing.

## Used By
- [Chat View](../features/chat-view.md)
- [Guide Images](../features/guide-images.md)
- [Guide Ingest](../features/guide-ingest.md)
- [Interface Language](../features/interface-language.md)
- [Landing Page](../features/landing-page.md)
- [Question Answering](../features/question-answering.md)
