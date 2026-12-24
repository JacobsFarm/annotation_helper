/** Which package set fits this machine. Kept free of Electron so it can be tested. */

/** One per lock file in `python-locks/`. */
export type Backend = 'cu130' | 'cu126' | 'cu121' | 'directml' | 'cpu' | 'mac'

export interface NvidiaGpu {
  /** CUDA compute capability, e.g. 7.5 for Turing and 12 for Blackwell. */
  capability: number
  /** Driver branch: the 610 of 610.88. */
  driver: number
}

/** PCI vendor ids of the other GPUs DirectML drives: AMD, Intel and Qualcomm. */
const DIRECTML_VENDORS = [0x1002, 0x8086, 0x5143]

/** The first card in `nvidia-smi --query-gpu=compute_cap,driver_version` output. */
export function parseNvidiaSmi(output: string): NvidiaGpu | null {
  const [capability, driver] = (output.trim().split('\n')[0] ?? '').split(',')
  const gpu = { capability: Number(capability), driver: Number(driver?.trim().split('.')[0]) }
  return gpu.capability > 0 && gpu.driver > 0 ? gpu : null
}

/**
 * CUDA 13 needs driver branch 580 and a Turing card or newer. CUDA 12.6 serves older
 * drivers and cards, but predates Blackwell (capability 10 and up). CUDA 12.1 is for a
 * driver older still, down to branch 531; its PyTorch stopped at 2.5 and knows nothing
 * past capability 9. `null` means the card cannot be used until its driver is updated -
 * which is worth saying, rather than quietly installing a CPU torch on a machine with a
 * GPU.
 */
export function cudaBackend({ capability, driver }: NvidiaGpu): 'cu130' | 'cu126' | 'cu121' | null {
  if (driver >= 580 && capability >= 7.5) return 'cu130'
  if (driver >= 560 && capability < 10) return 'cu126'
  if (driver >= 531 && capability <= 9) return 'cu121'
  return null
}

export function hasDirectMlGpu(vendorIds: number[]): boolean {
  return vendorIds.some((id) => DIRECTML_VENDORS.includes(id))
}

/** The PyTorch index a set comes from. PyPI's own Mac wheels need none. */
export function torchBackend(backend: Backend): string | null {
  if (backend === 'mac') return null
  return backend.startsWith('cu') ? backend : 'cpu'
}
