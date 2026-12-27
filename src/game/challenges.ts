import type { GoaPlace, RouteChallenge } from '../types/goa';

export const ROUTE_CHALLENGES: RouteChallenge[] = [
  {
    id: 'panaji-baga',
    title: 'Panaji to Baga Coastal Run',
    subtitle: 'Cross Mandovi, pass Reis Magos & glide up North Goa beach belt',
    fromQuery: 'Panaji',
    toQuery: 'Baga Beach',
    parTimeSec: 210,
    checkpointsCount: 6,
  },
  {
    id: 'old-goa-heritage',
    title: 'Old Goa Heritage Sprint',
    subtitle: 'Fast riverside run from Panaji to Basilica of Bom Jesus',
    fromQuery: 'Panaji',
    toQuery: 'Basilica of Bom Jesus',
    parTimeSec: 135,
    checkpointsCount: 5,
  },
  {
    id: 'atal-mapusa',
    title: 'Atal Setu to Mapusa Express',
    subtitle: 'Blast across the cable-stayed bridge north along NH66',
    fromQuery: 'Atal Setu Bridge',
    toQuery: 'Mapusa',
    parTimeSec: 170,
    checkpointsCount: 5,
  },
  {
    id: 'margao-palolem',
    title: 'Margao to Palolem South Glide',
    subtitle: 'Sweep down South Goa through palm groves to the crescent bay',
    fromQuery: 'Margao',
    toQuery: 'Palolem Beach',
    parTimeSec: 480,
    checkpointsCount: 8,
  },
  {
    id: 'ponda-dudhsagar',
    title: 'Ponda to Dudhsagar Ghat Climb',
    subtitle: 'Climb the winding Western Ghats roads into misty mountain country',
    fromQuery: 'Ponda',
    toQuery: 'Dudhsagar Falls',
    parTimeSec: 520,
    checkpointsCount: 8,
  },
];

const FEATURED_LANDMARK_NAMES = [
  'Panaji',
  'Miramar Beach',
  'Dona Paula',
  'Atal Setu Bridge',
  'Fort Aguada',
  'Reis Magos Fort',
  'Candolim Beach',
  'Calangute Beach',
  'Baga Beach',
  'Anjuna Beach',
  'Vagator',
  'Morjim Beach',
  'Terekhol Fort',
  'Mapusa',
  'Basilica of Bom Jesus',
  'Se Cathedral',
  'Mangueshi',
  'Vasco da Gama',
  'Margao',
  'Colva Beach',
  'Cavelossim Beach',
  'Cabo de Rama Fort',
  'Agonda Beach',
  'Palolem Beach',
  'Dudhsagar Falls',
];

export function matchPlace(places: GoaPlace[], query: string): GoaPlace | undefined {
  const low = query.toLowerCase();
  return (
    places.find((p) => p.name.toLowerCase() === low) ||
    places.find((p) => p.name.toLowerCase().includes(low))
  );
}

export function getFeaturedLandmarks(places: GoaPlace[]): GoaPlace[] {
  const list: GoaPlace[] = [];
  for (const name of FEATURED_LANDMARK_NAMES) {
    const p = matchPlace(places, name);
    if (p && !list.some((x) => x.name === p.name)) list.push(p);
  }
  return list;
}
