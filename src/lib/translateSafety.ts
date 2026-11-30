// Chrome's automatic page translation rewrites the text on the page: it wraps text in extra elements and moves nodes around. React, which keeps its own map
// of the page, then tries to remove or insert next to a node that is no longer where it expects, the browser throws
// "NotFoundError: Failed to execute 'removeChild' on 'Node'", React gives up and the whole page goes blank (seen right after signing in with Google).
// The standard remedy is to make those two DOM calls tolerate a node that has been moved. Translation keeps working; only what React cannot place is skipped.

type Insert = (node: Node, ref: Node | null) => Node
type Remove = (child: Node) => Node
export type NodeProto = { removeChild: Remove; insertBefore: Insert }

/** Wraps removeChild and insertBefore on the given prototype (Node.prototype in the browser). Safe to call twice. */
export function makeNodeCallsTolerant(proto: NodeProto & { __hnTolerant?: boolean }): void {
  if (proto.__hnTolerant) return
  proto.__hnTolerant = true
  const removeChild = proto.removeChild
  const insertBefore = proto.insertBefore
  proto.removeChild = function (this: Node, child: Node) {
    if (child && child.parentNode !== this) return child // already moved or removed (by the translator): nothing to do
    return removeChild.call(this, child)
  }
  proto.insertBefore = function (this: Node, node: Node, ref: Node | null) {
    if (ref && ref.parentNode !== this) return insertBefore.call(this, node, null) // the neighbour was moved: add at the end instead of failing
    return insertBefore.call(this, node, ref)
  }
}

if (typeof Node === 'function' && Node.prototype) makeNodeCallsTolerant(Node.prototype as unknown as NodeProto)
