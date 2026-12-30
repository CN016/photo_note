import { describe, expect, it } from 'vitest'
import { detailParentPath, detailParentPaths, planRouteMotion, type SharedOrigin } from './routeMotion'

const origin: SharedOrigin = {
  x: 24,
  y: 180,
  width: 164,
  height: 205,
  radius: 18,
  shadow: 'none',
  scrollX: 0,
  scrollY: 720,
}

describe('route motion planning', () => {
  it('expands a clicked list card into its detail route', () => {
    expect(planRouteMotion(
      { name: 'edit-inspiration', path: '/inspirations/abc' },
      { name: 'gallery', path: '/inspirations' },
      origin,
      null,
    )).toEqual({ kind: 'shared-forward', origin })
  })

  it('returns a detail route to its remembered list position', () => {
    expect(planRouteMotion(
      { name: 'gallery', path: '/inspirations' },
      { name: 'edit-inspiration', path: '/inspirations/abc' },
      null,
      origin,
    )).toEqual({ kind: 'shared-back', origin })
  })

  it('uses a page transition when a detail route is opened directly', () => {
    expect(planRouteMotion(
      { name: 'edit-inspiration', path: '/inspirations/abc' },
      { name: 'gallery', path: '/inspirations' },
      null,
      null,
    )).toEqual({ kind: 'page' })
  })

  it('does not animate same-path query updates', () => {
    expect(planRouteMotion(
      { name: 'projects', path: '/projects' },
      { name: 'projects', path: '/projects' },
      origin,
      origin,
    )).toEqual({ kind: 'none' })
  })

  it('knows the parent list of every shared detail route', () => {
    expect(detailParentPath({ name: 'portfolio-detail', path: '/portfolios/abc' })).toBe('/portfolios')
    // r44：交付工作区列表迁至 /delivery/tasks；交付汇总页 /delivery 不再是详情父级，策划总结消息成为新的来源。
    expect(detailParentPath({ name: 'delivery-task', path: '/delivery/tasks/abc' })).toBe('/delivery/tasks')
    expect(detailParentPaths({ name: 'delivery-task', path: '/delivery/tasks/abc' })).toEqual(['/delivery/tasks', '/messages', '/planning-messages'])
    expect(detailParentPath({ name: 'gallery', path: '/inspirations' })).toBeUndefined()
  })

  it('uses the shared transition between planning updates and a delivery detail, but not from the delivery hub', () => {
    expect(planRouteMotion(
      { name: 'delivery-task', path: '/delivery/tasks/abc' },
      { name: 'planning-messages', path: '/planning-messages' },
      origin,
      null,
    )).toEqual({ kind: 'shared-forward', origin })
    expect(planRouteMotion(
      { name: 'planning-messages', path: '/planning-messages' },
      { name: 'delivery-task', path: '/delivery/tasks/abc' },
      null,
      origin,
    )).toEqual({ kind: 'shared-back', origin })
    expect(planRouteMotion(
      { name: 'delivery-task', path: '/delivery/tasks/abc' },
      { name: 'delivery', path: '/delivery' },
      origin,
      origin,
    )).toEqual({ kind: 'page' })
  })

  it('uses the shared transition when a message card opens a resource detail', () => {
    expect(planRouteMotion(
      { name: 'edit-inspiration', path: '/inspirations/abc' },
      { name: 'messages', path: '/messages' },
      origin,
      null,
    )).toEqual({ kind: 'shared-forward', origin })
  })

  it('uses direction-aware slide motion for adjacent primary sections', () => {
    const next = planRouteMotion(
      { name: 'projects', path: '/projects' },
      { name: 'gallery', path: '/inspirations' },
      null,
      null,
      1,
    )
    const previous = planRouteMotion(
      { name: 'gallery', path: '/inspirations' },
      { name: 'projects', path: '/projects' },
      null,
      null,
      -1,
    )
    expect(next).toEqual({ kind: 'slide-next' })
    expect(previous).toEqual({ kind: 'slide-prev' })
  })

  it('keeps shared detail motion ahead of a queued section swipe', () => {
    expect(planRouteMotion(
      { name: 'edit-inspiration', path: '/inspirations/abc' },
      { name: 'gallery', path: '/inspirations' },
      origin,
      null,
      1,
    )).toEqual({ kind: 'shared-forward', origin })
  })

  it('uses live preview handoff when a real adjacent page is already handling the swipe motion', () => {
    expect(planRouteMotion(
      { name: 'delivery', path: '/delivery' },
      { name: 'projects', path: '/projects' },
      null,
      null,
      1,
      true,
    )).toEqual({ kind: 'live-next' })
    expect(planRouteMotion(
      { name: 'projects', path: '/projects' },
      { name: 'delivery', path: '/delivery' },
      null,
      null,
      -1,
      true,
    )).toEqual({ kind: 'live-prev' })
  })
})
