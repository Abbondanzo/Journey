/**
 * Airports that serve one city: flying home to Newark or LaGuardia is flying home to New York.
 *
 * Starts from IATA's list of cities with several airports, plus ones travellers and airlines treat the
 * same way though IATA doesn't (Newark, Baltimore, Oakland, Fort Lauderdale, the low-cost airports sold
 * under a bigger city's name). Being close isn't enough: Cologne and Düsseldorf, Edinburgh and Glasgow or
 * Manchester and Liverpool are nearer to each other than Stansted is to Gatwick, and aren't here.
 *
 * Named by the first airport's city. An airport is in one metro at most.
 */
export const METROS: string[][] = [
  // North America
  ['JFK', 'LGA', 'EWR', 'SWF', 'HPN', 'ISP'],
  ['DCA', 'IAD', 'BWI'],
  ['SFO', 'OAK', 'SJC'],
  ['LAX', 'BUR', 'LGB', 'ONT', 'SNA'],
  ['BOS', 'PVD', 'MHT'],
  ['ORD', 'MDW'],
  ['MIA', 'FLL', 'DJT'],
  ['MCO', 'SFB'],
  ['TPA', 'PIE'],
  ['DFW', 'DAL'],
  ['IAH', 'HOU'],
  ['PHX', 'AZA'],
  ['SEA', 'PAE'],
  ['ORF', 'PHF'],
  ['YYZ', 'YTZ', 'YHM', 'YKF'],
  ['YVR', 'YXX'],
  ['MEX', 'NLU', 'TLC'],
  // South America
  ['GRU', 'CGH', 'VCP'],
  ['GIG', 'SDU'],
  ['EZE', 'AEP'],
  // Europe
  ['LHR', 'LGW', 'LCY', 'LTN', 'STN', 'SEN'],
  ['CDG', 'ORY', 'BVA'],
  ['MXP', 'LIN', 'BGY'],
  ['FCO', 'CIA'],
  ['VCE', 'TSF'],
  ['BER', 'TXL', 'SXF'],
  ['FRA', 'HHN'],
  ['BRU', 'CRL'],
  ['BCN', 'GRO', 'REU'],
  ['ARN', 'BMA', 'NYO', 'VST'],
  ['OSL', 'TRF'],
  ['WAW', 'WMI'],
  ['GLA', 'PIK'],
  ['BFS', 'BHD'],
  ['KEF', 'RKV'],
  ['TFN', 'TFS'],
  ['SVO', 'DME', 'VKO', 'ZIA'],
  ['IST', 'SAW', 'ISL'],
  // Middle East and Africa
  ['DXB', 'DWC', 'SHJ'],
  ['IKA', 'THR'],
  ['JNB', 'HLA'],
  ['DSS', 'DKR'],
  // Asia and the Pacific
  ['HND', 'NRT'],
  ['KIX', 'ITM', 'UKB'],
  ['NGO', 'NKM'],
  ['CTS', 'OKD'],
  ['ICN', 'GMP'],
  ['PEK', 'PKX'],
  ['PVG', 'SHA'],
  ['TPE', 'TSA'],
  ['BKK', 'DMK'],
  ['KUL', 'SZB'],
  ['CGK', 'HLP'],
  ['YIA', 'JOG'],
  ['MEL', 'AVV'],
];
