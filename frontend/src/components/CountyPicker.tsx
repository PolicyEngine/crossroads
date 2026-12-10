'use client';

import { LA_COUNTY, useCounties } from '@/lib/counties';

interface CountyPickerProps {
  state: string;
  county: string;
  zip: string;
  onCountyChange: (county: string) => void;
  onZipChange: (zip: string) => void;
  /** Prefix for element ids, so two pickers can share a page. */
  id: string;
}

// County select, plus a ZIP code field for Los Angeles County, the one
// county policyengine-us splits into rating areas by ZIP code.
export default function CountyPicker({ state, county, zip, onCountyChange, onZipChange, id }: CountyPickerProps) {
  const counties = useCounties();
  const options = state && counties ? (counties[state] ?? []) : [];
  const placeholder = !state ? 'Select a state first' : counties ? 'Select a county' : 'Loading counties…';
  return (
    <>
      <div>
        <label className="label" htmlFor={`${id}-county`}>
          County
        </label>
        <select
          id={`${id}-county`}
          value={county}
          onChange={(e) => onCountyChange(e.target.value)}
          disabled={!state || !counties}
          className="select-field"
        >
          <option value="" disabled>
            {placeholder}
          </option>
          {options.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-gray-500">Marketplace premiums vary by county.</p>
      </div>
      {county === LA_COUNTY && (
        <div>
          <label className="label" htmlFor={`${id}-zip`}>
            ZIP code (optional)
          </label>
          <input
            id={`${id}-zip`}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            value={zip}
            onChange={(e) => onZipChange(e.target.value.replace(/\D/g, '').slice(0, 5))}
            className="input-field"
          />
          <p className="mt-1 text-xs text-gray-500">
            Los Angeles County has two marketplace rating areas, set by ZIP code.
          </p>
        </div>
      )}
    </>
  );
}
