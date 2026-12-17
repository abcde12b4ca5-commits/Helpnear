import { describe, expect, it } from 'vitest'
import { makeNodeCallsTolerant, type NodeProto } from '../../src/lib/translateSafety'

// A tiny stand-in for the DOM: the real calls throw when the node is not a child, exactly like the browser does.
class FakeNode {
  parentNode: FakeNode | null = null
  children: FakeNode[] = []
  removeChild(child: FakeNode): FakeNode {
    const i = this.children.indexOf(child)
    if (i < 0) throw new Error("NotFoundError: Failed to execute 'removeChild' on 'Node'")
    this.children.splice(i, 1); child.parentNode = null; return child
  }
  insertBefore(node: FakeNode, ref: FakeNode | null): FakeNode {
    if (ref) {
      const i = this.children.indexOf(ref)
      if (i < 0) throw new Error("NotFoundError: Failed to execute 'insertBefore' on 'Node'")
      this.children.splice(i, 0, node)
    } else this.children.push(node)
    node.parentNode = this; return node
  }
}
const proto = FakeNode.prototype as unknown as NodeProto & { __hnTolerant?: boolean }

describe('page translation safety', () => {
  it('before the fix: removing or inserting next to a moved node throws (what blanked the page)', () => {
    const parent = new FakeNode(), moved = new FakeNode()
    expect(() => parent.removeChild(moved)).toThrow('NotFoundError')
    expect(() => parent.insertBefore(new FakeNode(), moved)).toThrow('NotFoundError')
  })
  it('after the fix: the same calls are tolerated, and normal calls still work', () => {
    makeNodeCallsTolerant(proto)
    const parent = new FakeNode(), a = new FakeNode(), b = new FakeNode(), moved = new FakeNode()
    parent.insertBefore(a, null); parent.insertBefore(b, a)
    expect(parent.children).toEqual([b, a]) // order is kept for ordinary use
    expect(() => parent.removeChild(moved)).not.toThrow() // already gone: nothing happens
    const c = new FakeNode()
    expect(() => parent.insertBefore(c, moved)).not.toThrow() // neighbour moved: added at the end
    expect(parent.children).toEqual([b, a, c])
    parent.removeChild(a)
    expect(parent.children).toEqual([b, c])
  })
  it('is safe to install twice (it does not wrap itself again)', () => {
    makeNodeCallsTolerant(proto)
    const once = proto.removeChild
    makeNodeCallsTolerant(proto)
    expect(proto.removeChild).toBe(once)
  })
})
