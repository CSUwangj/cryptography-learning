# Domain glossary

## Learning experiences

- **Practice** — The top-level experience in which students complete interactive
  cryptography exercises.
- **Lab** — One Practice item that presents instructions and connects a student
  to a Challenge.
- **Lab ID** — The stable identifier of one Lab, unique across Practice.
  Category membership is not part of a Lab's identity.
- **Challenge** — The running interactive program through which a student
  completes a Lab.
- **Learning** — The top-level experience in which students study explanatory,
  visual cryptography content.
- **Learning Catalog** — The complete collection of Lesson categories and Lessons
  available from Learning. It is a destination within Learning, not a Lesson
  category or a separate top-level experience.
- **Learning Navigation** — The student-facing hierarchy of categories,
  Lessons, and Published Pages, identified by their localized names.
- **Published Page** — A page published independently of Public and registered
  in an existing Learning or Practice category. It can contain a course resource,
  a tool, or a report template and is distinct from a Lesson or Lab.
- **Lesson** — One Learning item that composes cryptographic operations,
  explanations, and visualizations.
- **Lesson ID** — The stable identity of a Lesson, independent of its localized
  title.
- **Lesson Title** — The localized, human-readable name of a Lesson. Different
  translations name the same Lesson rather than creating separate identities.
- **Step** — One ordered stage of a Lesson that may explain, request input,
  execute a CryptoGraph, visualize a trace, or provide local feedback.
- **CryptoGraph** — A typed graph of cryptographic operations whose execution
  produces values and teaching traces.
- **Alphabet Mapping** — An explicit ordered set of unique symbols with consecutive
  numeric positions. Its order defines the symbol positions used by classical ciphers.
- **Alphabet Symbol** — A member of an Alphabet Mapping, distinct from the text
  encoding used to enter or display it.
- **Teaching SPN** — A small substitution-permutation network designed to make
  substitutions, permutations, key mixing, and round state inspectable.
- **Cryptographic Primitive** — An operation-level cryptographic building block,
  such as XOR, addition, substitution, an AES transform, or key expansion. A
  primitive is represented at execution time by a CryptoGraph operation and is
  independent of any Lesson.
- **Visualizer** — A compiled-in, versioned teaching view that transforms typed
  CryptoGraph values and semantic traces into an interactive presentation.
- **Presentation Kind** — A structural family of teaching presentations, such as
  an SPN cipher, shared by algorithms with the same presentation needs.
- **Bit-Width Value** — A complete cryptographic value represented as `bit<size>`;
  teaching views preserve the operation's full state width instead of splitting
  the main presentation into implementation-level words.
- **Operation Row** — One ordered trace stage in a teaching view. An operation
  row presents the complete state for that stage; internal word-sized steps may
  remain in trace metadata without becoming separate main-view rows.
- **Detail Lineage View** — The key-schedule presentation that draws every
  structural bit dependency by default, including dense fan-in and fan-out.
- **Bit Grouping** — Optional per-operation metadata that draws boundaries at a
  fixed interval such as every 8 or 32 bits. Rows without grouping remain an
  unsegmented bit sequence; the grouping is presentation metadata, not a new
  cryptographic value type.
- **Pass-Through Lineage** — A stage relation in which bits unaffected by an
  operation continue through the stage without a new dependency edge; only the
  operation's actual injection or transformation point receives new lineage.
- **Bit Lineage** — The structural dependency relationships connecting a selected
  bit to its ancestors and descendants through cryptographic operations. Lineage
  does not assert that the selected bit individually caused an observed difference.
- **Lineage Unit** — A group of bits selected together, such as a byte or word.
  Highlighting a unit because it contains related bits does not make its remaining
  bits related. Selecting the whole unit starts lineage from all of its bits.
  _Avoid:_ Bit Grouping when the selection unit is meant
- **Lineage Selection** — The source bits deliberately chosen as the origin of
  dependency inspection. In a v2 single-execution cipher/schedule overlay, this
  origin is shared and survives covering or revealing its source view.
- **Schedule Generation Order** — The order in which key-schedule states and round
  keys are derived, independent of where they appear in a teaching view.
- **Key Consumption Order** — The order in which a cipher uses round keys, which
  may differ from their Schedule Generation Order without changing their identities.
- **Generic Block-Cipher Presentation** — The complete state-flow presentation for
  a block-cipher trace, including operation rows, values, and structural relationships.
  It is the base presentation for both encryption and decryption.
- **Encryption Presentation** — A Generic Block-Cipher Presentation that may show a
  key-expansion overlay aligned to encryption round keys.
- **Decryption Presentation** — A Generic Block-Cipher Presentation that may show a
  key-expansion overlay aligned to decryption key-consumption order.
- **Key-Expansion Presentation** — A standalone presentation of schedule operations
  and their full-state lineage. It has no block-cipher frame or change background and
  does not participate in overlays.
- **Key-Expansion Overlay** — A key-expansion view temporarily aligned over an
  Encryption or Decryption Presentation. In v2, decryption arranges schedule blocks
  in Key Consumption Order while retaining their internal Schedule Generation Order
  and original identities.
- **Key-Change Avalanche Comparison** — An `avalanche@1` comparison in which the
  original key differs by exactly one bit while the cipher data and other
  independent inputs remain identical. It uses the same semantic comparison
  model as data-change avalanche.
- **Schedule Comparison** — The baseline/changed comparison of key-expansion
  trace checkpoints produced by one key-change avalanche execution. It may be
  shown as a Key-Expansion Overlay or as a standalone schedule presentation
  when no cipher state-flow is present.
- **Key-Change Binding Contract** — A key-change avalanche comparison has exactly
  one changed bit in its original `key` input. Baseline and changed keys have
  equal width; derived round keys may differ by multiple bits. Decryption
  schedule rows follow cipher consumption order while retaining source iteration
  metadata. Paired rows align only by stable semantic path/id. Incomplete pairs
  keep explicit gaps; their ratio is unavailable. Key-change views require explicit Lesson
  declaration and never appear in the default plaintext-change view.
- **View-Local Lineage** — The Key-Change Avalanche Comparison's lineage scope,
  limited to the currently active schedule or cipher view. Cross-view relationships are
  not drawn as lineage edges; baseline/changed value differences may still be
  marked in each view and summarized accessibly.
- **View-Scoped Selection** — The Key-Change Avalanche Comparison's selection scope,
  in which one selected Lineage Unit belongs only to the active view.
  Switching between schedule and cipher views clears selection; no cross-view
  selected-bit identity is retained.
- **Mobile Practice View** — The narrow-viewport presentation of Practice in
  which one selected Lab is the primary surface and Lab navigation is secondary.
  _Avoid:_ mobile Practice page, phone layout
- **Practice Navigation** — The student-facing hierarchy of categories, Labs,
  and Published Pages. Completion Records is a distinct destination, not an
  item or category in that hierarchy.
  _Avoid:_ Practice menu

## Interface language

- **Localized UI Copy** — Fixed text authored by the application and shown in a
  supported language. It excludes Lesson or Lab content, stable identifiers,
  and user-supplied content.
- **Application UI Icon** — An icon selected by the application to communicate a
  fixed navigation, action, status, or control-state meaning. It is distinct from
  author-selected content icons, branding, teaching notation, and graphics drawn
  by a UI library.

## Agent workflow

- **Handoff Packet** — The external JSON record that freezes one staged review snapshot, its Check Plan, check evidence, and formal review records.
- **Check Plan** — The executable checks selected by the repository planner for a Handoff Packet, including each command, working directory, environment, and selection reason.
- **Excluded Change** — A staged, unstaged, untracked, or otherwise observed path outside the ticket target, classified with an explicit reason during packet creation.

## Completion

- **Student ID** — The identifier a student supplies for a Completion Claim.
  It is self-asserted and does not prove the student's identity.
- **Completion Evidence** — A trusted Lab Host's signed assertion that a
  self-identified student completed a Lab in a Course Run.
- **Quarantined Completion Evidence** — Completion Evidence that an operator has
  deliberately removed from active delivery after an exceptional failure while
  retaining it for audit.
- **Completion Claim** — The stored, user-visible record derived from verified
  Completion Evidence. It is not proof of the student's identity.
- **Completion Time** — The public time asserted by a trusted Lab Host for a
  student's Lab completion. It is distinct from the backend's private receipt time.
- **Completion Record** — The plain-language, student-facing presentation of a
  Completion Claim, including its Completion Time. It remains explicitly unofficial
  and does not authenticate the Student ID.
  _Avoid:_ Completion Claim in student-facing copy
- **Completion Board** — The explicitly unofficial view of Completion Claims for
  one Course Run, showing self-asserted Student IDs, completed Lab IDs, and their
  Completion Times.
- **Course Run** — One offering of the course for which completions are tracked
  independently.
- **Lab Host** — A machine that runs one or more Challenges.
- **Host Completion Relay** — The single trusted participant for one Lab Host,
  shared by that Host's Challenges, that accepts local completion reports and
  issues Completion Evidence.
