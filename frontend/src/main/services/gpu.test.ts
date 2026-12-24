import { describe, expect, it } from 'vitest'
import { cudaBackend, hasDirectMlGpu, parseNvidiaSmi, torchBackend } from './gpu'

describe('parseNvidiaSmi', () => {
  it('reads the first card', () => {
    expect(parseNvidiaSmi('12.0, 610.88\r\n7.5, 610.88\r\n')).toEqual({
      capability: 12,
      driver: 610
    })
  })

  it('finds nothing in an error message', () => {
    expect(parseNvidiaSmi('NVIDIA-SMI has failed')).toBeNull()
    expect(parseNvidiaSmi('')).toBeNull()
  })
})

describe('cudaBackend', () => {
  it.each([
    [12, 610, 'cu130'],
    [7.5, 580, 'cu130'],
    [8.6, 572, 'cu126'],
    [6.1, 610, 'cu126'],
    [12, 572, null],
    [8.6, 537, 'cu121'],
    [6.1, 531, 'cu121'],
    [8.6, 528, null],
    [12, 537, null]
  ])('capability %s with driver %s gives %s', (capability, driver, expected) => {
    expect(cudaBackend({ capability, driver })).toBe(expected)
  })
})

describe('hasDirectMlGpu', () => {
  it('knows AMD and Intel, but not a virtual display adapter', () => {
    expect(hasDirectMlGpu([0x1414, 0x1002])).toBe(true)
    expect(hasDirectMlGpu([0x8086])).toBe(true)
    expect(hasDirectMlGpu([0x1414])).toBe(false)
  })
})

describe('torchBackend', () => {
  it('takes torch for DirectML from the CPU index', () => {
    expect(torchBackend('directml')).toBe('cpu')
    expect(torchBackend('cu126')).toBe('cu126')
    expect(torchBackend('mac')).toBeNull()
  })
})
