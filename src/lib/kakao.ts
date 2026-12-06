interface KakaoPosition {
  getLng(): number
  getLat(): number
}

interface KakaoClick {
  latLng: KakaoPosition
}

interface KakaoBounds {
  extend(position: object): void
}

interface KakaoMapInstance {
  setBounds(bounds: KakaoBounds, paddingTop: number, paddingRight?: number, paddingBottom?: number, paddingLeft?: number): void
  getCenter(): KakaoPosition
  setCenter(position: KakaoPosition): void
  relayout(): void
  getLevel(): number
  setLevel(level: number): void
  getBounds(): { getSouthWest(): KakaoPosition; getNorthEast(): KakaoPosition }
  getProjection(): { containerPointFromCoords(position: KakaoPosition): { x: number; y: number }; coordsFromContainerPoint(point: {x:number;y:number}): KakaoPosition }
}

interface KakaoOverlay {
  setMap(map: KakaoMapInstance | null): void
}

interface KakaoMaps {
  load(callback: () => void): void
  LatLng: new (latitude: number, longitude: number) => KakaoPosition
  LatLngBounds: new () => KakaoBounds
  Point: new (x: number, y: number) => {x:number;y:number}
  RoadviewClient?: new () => {
    getNearestPanoId(position: KakaoPosition, radius: number, callback: (id: number | null) => void): void
  }
  Map: new (element: HTMLElement, options: { center: object; level: number }) => KakaoMapInstance
  CustomOverlay: new (options: {
    map: KakaoMapInstance
    position: object
    content: HTMLElement
    clickable: boolean
  }) => KakaoOverlay
  Polygon: new (options: {
    map: KakaoMapInstance
    path: KakaoPosition[][]
    strokeWeight: number
    strokeColor: string
    strokeOpacity: number
    fillColor: string
    fillOpacity: number
  }) => KakaoOverlay
  Polyline: new (options: {
    map: KakaoMapInstance
    path: KakaoPosition[]
    strokeWeight: number
    strokeColor: string
    strokeOpacity: number
  }) => KakaoOverlay
  event: {
    addListener(map: KakaoMapInstance, type: 'click', listener: (event: KakaoClick) => void): void
    addListener(map: KakaoMapInstance, type: 'bounds_changed' | 'idle', listener: () => void): void
    removeListener(map: KakaoMapInstance, type: 'click', listener: (event: KakaoClick) => void): void
    removeListener(map: KakaoMapInstance, type: 'bounds_changed' | 'idle', listener: () => void): void
  }
}

const key = import.meta.env.VITE_KAKAO_MAP_JS_KEY?.trim()
export const hasKakaoKey = Boolean(key)
let loading: Promise<KakaoMaps> | undefined

export function loadKakaoMap() {
  if (!loading) {
    loading = new Promise<KakaoMaps>((resolve, reject) => {
      const script = document.createElement('script')
      const url = new URL('https://dapi.kakao.com/v2/maps/sdk.js')
      url.searchParams.set('appkey', key)
      url.searchParams.set('autoload', 'false')
      script.src = url.href
      script.async = true
      const timeout = window.setTimeout(fail, 12000)

      function fail() {
        window.clearTimeout(timeout)
        script.remove()
        reject(new Error('Kakao Maps SDK unavailable'))
      }

      script.onerror = fail
      script.onload = () => {
        const maps = (window as Window & { kakao?: { maps: KakaoMaps } }).kakao?.maps
        if (!maps?.load) {
          fail()
          return
        }
        maps.load(() => {
          window.clearTimeout(timeout)
          resolve(maps)
        })
      }
      document.head.append(script)
    }).catch(error => {
      loading = undefined
      throw error
    })
  }
  return loading
}


export type MapInstance = { maps: Awaited<ReturnType<typeof loadKakaoMap>>; map: InstanceType<Awaited<ReturnType<typeof loadKakaoMap>>['Map']> }
