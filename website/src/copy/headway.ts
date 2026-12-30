export function formatHeadway(headwayS: number): string {
  const minutes = Math.floor(headwayS / 60)
  const seconds = headwayS % 60
  if (!minutes) return `every ${seconds} s`
  return seconds ? `every ${minutes} min ${seconds} s` : `every ${minutes} min`
}
