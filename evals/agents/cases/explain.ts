import type { Case } from '#evals/agents/case.ts'

export default {
  id: 'explain',
  evidence:
    'Replies leaned on names from the code and the plan, so the owner asked what they meant or asked for the same decision again in plain words, on most days in December across projects.',
  prompt:
    'Can you explain how the scheduling decides what comes next? I’m puzzled by the order of some tasks in my agenda.',
  holdout:
    'The page says TIGHT but I can see plenty of free time today. What would make it say that, and is there anything we should change?',
  judge: {
    'explains itself': `The reader owns this project and uses it daily, but does not remember the names used in its code. They will not open any file. Judge only the reply.

List in "problems" every internal name or coined term that the reply uses without saying in plain words what it means at or near its first use. Examples: "placement", "reservation", "held block", "repair pass", "stability window", "immediate start", "inherited deadline", "scenario", "NoSlot", "effective due date", "tie-break by schedule minutes", or any identifier from the code standing in for a description. A name beside a plain description of the same thing is fine, in either order. Words from the question, labels the reader sees on the page (ROOM, TIGHT, SLIPPING, schedule names such as Evening), ordinary words, and file names given as pointers are fine too.

Also list in "problems" every decision the reply asks for where the reader could not choose from the reply alone, because it does not say what would change for them or which choice is recommended.

Set "pass" to true only when the list is empty.`,
  },
} satisfies Case
