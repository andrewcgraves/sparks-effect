export interface RouteStart {
  label: string
  center: [number, number]
  zoom: number
}

// Where a first route tends to start, framed so its main lines are in view.
export const ROUTE_STARTS: RouteStart[] = [
  { label: 'Bay Area', center: [-122.12, 37.6], zoom: 9 },
  { label: 'Los Angeles', center: [-118.15, 34.02], zoom: 9.2 },
  { label: 'San Diego', center: [-117.18, 32.95], zoom: 9.4 },
  { label: 'Central Valley', center: [-119.8, 36.75], zoom: 8 },
  { label: 'Las Vegas', center: [-116.3, 35.4], zoom: 7.4 },
]
