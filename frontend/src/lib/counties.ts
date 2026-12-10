import { useEffect, useState } from 'react';

// County codes and names by state, exported from the pinned policyengine-us
// (scripts/export_counties.py). Loaded on demand: about 30 kB compressed.
export type CountyList = Record<string, [code: string, name: string][]>;

/** Los Angeles County has two marketplace rating areas, set by ZIP code. */
export const LA_COUNTY = 'LOS_ANGELES_COUNTY_CA';

let loaded: CountyList | null = null;
let loading: Promise<CountyList> | null = null;

export function loadCounties(): Promise<CountyList> {
  loading ??= import('@/data/counties.json').then((m) => {
    loaded = m.default as unknown as CountyList;
    return loaded;
  });
  return loading;
}

export function useCounties(): CountyList | null {
  const [data, setData] = useState<CountyList | null>(loaded);
  useEffect(() => {
    if (data) return;
    let live = true;
    loadCounties().then((d) => {
      if (live) setData(d);
    });
    return () => {
      live = false;
    };
  }, [data]);
  return data;
}

export function countyName(counties: CountyList | null, state: string, code?: string): string | null {
  if (!code) return null;
  return counties?.[state]?.find(([c]) => c === code)?.[1] ?? null;
}

/** The county to preselect for a state: its only county (DC), else none. */
export function onlyCounty(state: string): string {
  const list = loaded?.[state];
  return list && list.length === 1 ? list[0][0] : '';
}
