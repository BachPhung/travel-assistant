# Conversation Thread

One conversation between an account and the assistant: an ordered list of questions and answers, identified by a client-chosen id of 1–100 characters.

## Scope
- A thread id is unique per account: two accounts using the same id have two separate threads.
- A thread's title is its first question, whitespace collapsed, cut to 80 characters at a word boundary past character 40 when one exists, followed by "…" when cut.
- A thread's update time is the time of its latest question.

## Used By
- [Question Answering](../features/question-answering.md)
- [Thread History](../features/thread-history.md)
