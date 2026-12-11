// Effect's graph algorithms are still marked unstable.
// @effect-diagnostics unstableApiUsage:off
import { Graph, Option } from 'effect'

import type { Action, ActionId } from '#domain/omnifocus.ts'

/** Only members of a cycle, excluding actions that merely depend on one. */
export const cycleIds = (actions: readonly Action[]) => {
  const graph = Graph.directed<ActionId, undefined>((g) => {
    const nodes = new Map(actions.map((a) => [a.id, Graph.addNode(g, a.id)]))
    for (const { id, predecessorIds } of actions) {
      const to = nodes.get(id)
      for (const predecessor of predecessorIds) {
        const from = nodes.get(predecessor)
        if (from !== undefined && to !== undefined) {
          Graph.addEdge(g, from, to, undefined)
        }
      }
    }
  })
  const ids: ActionId[] = []
  for (const component of Graph.stronglyConnectedComponents(graph)) {
    for (const node of component) {
      if (component.length > 1 || Graph.hasEdge(graph, node, node)) {
        ids.push(Option.getOrThrow(Graph.getNode(graph, node)))
      }
    }
  }
  return ids
}
