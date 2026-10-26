# Specs

The spec graph states what the travel assistant must do, in domain terms. Code is how it does it today: when the two disagree, the spec is the intent and the code is the gap.

## Node types

| Folder | Holds | Owns |
|---|---|---|
| `concepts/` | Vocabulary, limits and invariants several features share | Definitions that hold even if every feature using them were deleted |
| `features/` | One user-visible or external-system behavior | The rules of that one workflow |
| `constraints/` | One rule that holds across the whole system | A global invariant |

Each fact has one owner. A node that needs a fact owned elsewhere links to it instead of restating it.

## Writing a node

- State observable behavior: who, when, what result. Leave out function, table and file names unless the mechanism itself is the requirement (then put it under `## Implementation Guidance`).
- Exact values or nothing: "at most 20", not "a few". A value the spec leaves out is free to change.
- Current intent only. No history, ticket numbers, rationale or implementation status inside a node.

Templates:

```markdown
# Concept Name

One-line definition.

## Section
- Rules.

## Used By
- [Feature Name](../features/feature-name.md)
```

```markdown
# Feature Name

One line: the behavior space and its key rule.

## Concepts
- constrained_by → [Concept Name](../concepts/concept-name.md) — why it applies here

## Dependencies
- depends_on → [Other Feature](other-feature.md) — what must keep working

## Behavior Section
- Rules, scenarios, tables.
```

```markdown
# Constraint Name

The rule in one sentence.

## Applies To
- What it governs.

## Behavior Section
- Observable rules.
```

## Links

| Role | Meaning |
|---|---|
| `constrained_by` | The target's rules apply here |
| `depends_on` | The target behavior must exist and keep working |
| `refines` | This node inherits the target's rules and narrows them |
| `overrides` | This node replaces one named rule of the target, in this scope |

Every link resolves. A feature linking a concept appears in that concept's `## Used By`. Every node is listed in `index.md`.

## Support files

These are not canonical; each has one reader and a rule for when rows leave.

| File | Holds | Read when | A row leaves when |
|---|---|---|---|
| `implementation-gaps.md` | Places where the code does not yet do what a node says | Planning work; before changing the named nodes | The code matches the node (delete the row in the same change) |
| `curation-debt.md` | Problems in the specs themselves: unclear ownership, duplicates, nodes to split | Reviewing the graph | The nodes are fixed |

## Changing behavior

1. Edit the nodes first and review the spec diff (`git diff -- specs`): that diff is the change.
2. Implement until the code matches; delete any `implementation-gaps.md` row it closes.
3. If the code cannot match yet, add a row to `implementation-gaps.md` instead of weakening the node.
