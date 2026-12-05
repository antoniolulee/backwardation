const groups = {
  'Energy': [
    ['B', 'Brent', 'ICE Europe'], ['BZ', 'Brent Financial', 'NYMEX'],
    ['CL', 'WTI Crude Oil', 'NYMEX'], ['HH', 'Financial Natural Gas', 'NYMEX'],
    ['HO', 'ULSD Heating Oil', 'NYMEX'], ['MCL', 'Micro WTI', 'NYMEX'],
    ['NG', 'Henry Hub Natural Gas', 'NYMEX'], ['QG', 'E-mini Natural Gas', 'NYMEX'],
    ['RB', 'RBOB Gasoline', 'NYMEX'], ['TTF', 'Dutch TTF Natural Gas', 'ICE Europe'],
    ['ZK', 'Ethanol', 'CBOT'],
  ],
  'Metals': [
    ['ALI', 'Aluminum', 'COMEX'], ['GC', 'Gold', 'COMEX'], ['HG', 'Copper', 'COMEX'],
    ['HRC', 'Hot-Rolled Coil Steel', 'COMEX'], ['MGC', 'Micro Gold', 'COMEX'],
    ['PA', 'Palladium', 'NYMEX'], ['PL', 'Platinum', 'NYMEX'], ['SI', 'Silver', 'COMEX'],
    ['SIL', 'Micro Silver', 'COMEX'],
  ],
  'Agriculture': [
    ['C', 'London Cocoa', 'ICE Europe'], ['CB', 'Butter', 'CME'],
    ['CC', 'Cocoa', 'ICE US'], ['CPO', 'Palm Oil', 'CME'], ['CSC', 'Cheese', 'CME'],
    ['CT', 'Cotton No. 2', 'ICE US'], ['DC', 'Class III Milk', 'CME'],
    ['EBM', 'Milling Wheat', 'Eurex'], ['GF', 'Feeder Cattle', 'CME'],
    ['HE', 'Lean Hogs', 'CME'], ['KC', 'Arabica Coffee', 'ICE US'],
    ['KE', 'Kansas City Wheat', 'CBOT'], ['LBS', 'Lumber', 'CME'],
    ['LE', 'Live Cattle', 'CME'], ['OJ', 'Orange Juice', 'ICE US'],
    ['PRK', 'Pork Cutout', 'CME'], ['RM', 'Robusta Coffee', 'ICE Europe'],
    ['RS', 'Canola', 'ICE'], ['SB', 'Sugar No. 11', 'ICE US'], ['XC', 'Mini Corn', 'CBOT'],
    ['ZC', 'Corn', 'CBOT'], ['ZL', 'Soybean Oil', 'CBOT'], ['ZM', 'Soybean Meal', 'CBOT'],
    ['ZO', 'Oats', 'CBOT'], ['ZR', 'Rough Rice', 'CBOT'], ['ZS', 'Soybeans', 'CBOT'],
    ['ZW', 'Chicago Wheat', 'CBOT'],
  ],
};

export const markets = Object.entries(groups).flatMap(([sector, entries]) =>
  entries.map(([root, name, exchange]) => ({ root, name, exchange, sector })));
