export const STATIONS = [
  {
    id: 'river',
    name: '92.5 The River',
    frequency: '92.5',
    stream: 'https://stream.aiir.com/zldowpltglhtv',
    metadataStream: 'https://nebcoradio.com:8443/WXRV',
    fallbacks: [{ url: 'https://nebcoradio.com:8443/WXRV', verified: true }],
    site: 'https://theriverboston.com/listen/'
  },
  {
    id: 'wror',
    name: '105.7 WROR',
    frequency: '105.7',
    stream: 'https://playerservices.streamtheworld.com/api/livestream-redirect/WRORFM.mp3',
    site: 'https://wror.com/'
  },
  // Cape Cod's X is now Cape Cod Q's (WQRC) and Ocean 104.7 (WOCN) streams too; both are
  // Salt Air Broadcasting streams.
  {
    id: 'wqrc',
    name: "Cape Cod Q's",
    frequency: '99.9',
    stream: 'https://stream.saltairbroadcasting.com/WQRC',
    songFirst: true,
    site: 'https://capecodsq.com/'
  },
  {
    id: 'wocn',
    name: 'Ocean 104.7',
    frequency: '104.7',
    stream: 'https://stream.saltairbroadcasting.com/WOCN',
    songFirst: true,
    site: 'https://www.ocean1047.com/'
  },
  {
    id: 'hjy',
    name: '94HJY',
    frequency: '94.1',
    stream: 'https://stream.revma.ihrhls.com/zc2049',
    site: 'https://94hjy.iheart.com/'
  }
];
