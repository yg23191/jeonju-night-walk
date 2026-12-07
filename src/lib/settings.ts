// User-facing control bounds live here so civil/public controls cannot drift apart.
export const luxThreshold={initial:5,min:.5,max:20,step:.5} as const

// Shared by browser controls, aggregation validation and the Node API.
export const reportSettings={
  defaultDays:30,periodDays:[7,30,90],
  defaultBinMeters:10,binMeters:[5,10,20,50],
  minBinMeters:2,maxBinMeters:50,maxRangeDays:366,
} as const

export const communitySettings={refreshMs:30_000} as const

// Preserve the existing model assumption in both survey and route calculations.
export const lightingAssumptions={cornerTransmission:.05} as const

// The image contract must match client tiling and server request validation.
export const crimeMapSettings={minImagePixels:32,maxImagePixels:1024,maxConcurrentRequests:3} as const
