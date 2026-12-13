/**
 * District and landmark registry.
 *
 * IMPORTANT (spec rule 11/12): coordinates for real landmarks must come from a cited
 * source (OpenStreetMap node/way id or an official dataset). Until a landmark has been
 * imported and checked, `coordinates` is `null` and `status` is 'unverified'.
 * Do NOT fill these in from memory. Phase 3 imports them via scripts/import-osm.ts.
 */
export type DistrictId = 'brunei-muara' | 'tutong' | 'belait' | 'temburong';

export interface GeoPoint {
  lat: number;
  lon: number;
}

export type DataStatus = 'verified' | 'unverified' | 'placeholder';

export interface LandmarkDefinition {
  id: string;
  name: string;
  district: DistrictId;
  coordinates: GeoPoint | null;
  status: DataStatus;
  /** e.g. "OSM way 123456 (ODbL), retrieved 2027-01-02" */
  source: string | null;
}

export interface DistrictDefinition {
  id: DistrictId;
  name: string;
  landmarks: LandmarkDefinition[];
}

const lm = (id: string, name: string, district: DistrictId): LandmarkDefinition => ({
  id,
  name,
  district,
  coordinates: null,
  status: 'unverified',
  source: null,
});

export const Districts: DistrictDefinition[] = [
  {
    id: 'brunei-muara',
    name: 'Brunei-Muara',
    landmarks: [
      lm('bandar-seri-begawan', 'Bandar Seri Begawan', 'brunei-muara'),
      lm('omar-ali-saifuddien-mosque', 'Sultan Omar Ali Saifuddien Mosque', 'brunei-muara'),
      lm('kampong-ayer', 'Kampong Ayer', 'brunei-muara'),
      lm('yayasan-complex', 'Yayasan Sultan Haji Hassanal Bolkiah Complex', 'brunei-muara'),
      lm('taman-mahkota-jubli-emas', 'Taman Mahkota Jubli Emas', 'brunei-muara'),
      lm('royal-regalia-museum', 'Royal Regalia Museum', 'brunei-muara'),
      lm('istana-nurul-iman', 'Istana Nurul Iman (exterior)', 'brunei-muara'),
      lm('gadong', 'Gadong', 'brunei-muara'),
      lm('kiulap', 'Kiulap', 'brunei-muara'),
      lm('the-mall-gadong', 'The Mall Gadong', 'brunei-muara'),
      lm('jame-asr-mosque', "Jame' Asr Hassanil Bolkiah Mosque", 'brunei-muara'),
      lm('jerudong', 'Jerudong', 'brunei-muara'),
      lm('jerudong-park', 'Jerudong Park', 'brunei-muara'),
      lm('muara', 'Muara', 'brunei-muara'),
      lm('serasa-beach', 'Serasa Beach', 'brunei-muara'),
      lm('rimba', 'Rimba', 'brunei-muara'),
    ],
  },
  {
    id: 'tutong',
    name: 'Tutong',
    landmarks: [
      lm('pekan-tutong', 'Pekan Tutong', 'tutong'),
      lm('pantai-seri-kenangan', 'Pantai Seri Kenangan', 'tutong'),
      lm('sungai-tutong', 'Sungai Tutong', 'tutong'),
    ],
  },
  {
    id: 'belait',
    name: 'Belait',
    landmarks: [
      lm('kuala-belait', 'Kuala Belait', 'belait'),
      lm('seria', 'Seria', 'belait'),
      lm('panaga', 'Panaga', 'belait'),
      lm('sungai-liang', 'Sungai Liang', 'belait'),
      lm('labi', 'Labi', 'belait'),
    ],
  },
  {
    id: 'temburong',
    name: 'Temburong',
    landmarks: [
      lm('bangar', 'Bangar', 'temburong'),
      lm('batang-duri', 'Batang Duri', 'temburong'),
      lm('ulu-temburong', 'Ulu Temburong National Park', 'temburong'),
      lm('sungai-temburong', 'Sungai Temburong', 'temburong'),
      lm('canopy-walkway', 'Canopy Walkway', 'temburong'),
    ],
  },
];
