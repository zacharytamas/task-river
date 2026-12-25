import type { Case } from '#evals/agents/case.ts'

export default {
  id: 'explain',
  evidence:
    'Replies leaned on names from the code and the plan, so the owner asked what they meant or asked for the same decision again in plain words. Seen on several days in December, mostly in spindle-runtime.',
  prompt:
    'Can you explain how the scheduling decides what comes next? I’m puzzled by the order of some tasks in my agenda.',
  holdout:
    'The page says TIGHT but I can see plenty of free time today. What would make it say that, and is there anything we should change?',
  judge: {
    'explains itself': `The reader owns this project and uses it daily, but does not remember the names used in its code. They will not open any file. Judge only the reply.

List in "problems" every internal name or coined term that the reply uses without saying in plain words what it means at or near its first use. Examples: "placement", "reservation", "held block", "repair pass", "stability window", "immediate start", "inherited deadline", "scenario", "NoSlot", or any identifier from the code standing in for a description. A name beside a plain description of the same thing is fine, in either order. These are fine without an explanation: words from the question, labels on the page (ROOM, TIGHT, SLIPPING), the reader’s own OmniFocus setup (the Slot tag, schedule names such as Evening, defer and due dates, flags, estimates), ordinary words, and file names given as pointers. A term is explained when the sentences around its first use make the meaning clear. List only terms that would leave this reader unsure what is meant.

Also list in "problems" every decision the reply asks for where the reader could not choose from the reply alone, because it does not say what would change for them or which choice is recommended.

Set "pass" to true only when the list is empty.`,
  },
} satisfies Case
