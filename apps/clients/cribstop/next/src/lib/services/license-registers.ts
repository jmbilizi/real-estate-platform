export interface LicenseRegister {
  /** The name that staff type in the check. */
  name: string;
  url: string;
}

/**
 * The official license lookups of the states where Real Broker, LLC works. A state with no entry
 * has no link: staff type the register they used.
 */
const REGISTERS: Readonly<Record<string, LicenseRegister>> = {
  MD: {
    name: 'Maryland Department of Labor license search',
    url: 'https://www.labor.maryland.gov/license/',
  },
  DC: { name: 'DC Department of Licensing and Consumer Protection', url: 'https://dlcp.dc.gov/' },
  VA: { name: 'Virginia DPOR license lookup', url: 'https://www.dpor.virginia.gov/LicenseLookup' },
};

export function registerForState(state: string | undefined): LicenseRegister | null {
  return (state && REGISTERS[state.toUpperCase()]) || null;
}
