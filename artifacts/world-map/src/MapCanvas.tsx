import { memo, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { MouseEvent, Ref } from "react";
import { ComposableMap, Geographies, Geography, Marker, ZoomableGroup } from "react-simple-maps";
import type { RsmGeography } from "react-simple-maps";
import { TCC_DATA, TCC_REGIONS, TCC_BY_NAME, TCC_BY_GEO_ID, type TccEntry } from "./tccData";
import { COUNTRY_DATA, US_STATE_DATA, CONTINENT_COLORS } from "./countryData";
import {
  WORLD_URL, US_STATES_URL, CA_PROVINCES_URL, MICROSTATE_MARKERS,
  TCC_US_STATE_ENTRIES, FIPS_TO_TCC_NAME,
} from "./mapGeography";

export type MapGeography = RsmGeography;
type GeographiesRenderProps = { geographies: MapGeography[] };

export const US_STATE_COLOR = "#ef4444";
const US_STATE_HOVER_COLOR = "#dc2626";
export const CA_PROVINCE_COLOR = "#f97316";
const CA_PROVINCE_HOVER_COLOR = "#ea580c";
const SELECTED_COLOR = "#facc15";

export const BUCKET_LIST_COLOR = "#a37c1a";
const BUCKET_LIST_HOVER_COLOR = "#c49a22";
export const BUCKET_LIST_STROKE = "#fbbf24";

function getCountryFill(numericCode: string, isSelected: boolean, isHovered: boolean, isVisited: boolean, isBucketList: boolean) {
  if (isSelected) return SELECTED_COLOR;
  if (numericCode === "304") numericCode = "208"; // Greenland → Denmark
  const data = COUNTRY_DATA[numericCode];
  if (data) {
    if (isVisited) {
      const base = CONTINENT_COLORS[data.continent ?? ""] ?? "#64748b";
      return isHovered ? base : base + "cc";
    }
    if (isBucketList) return isHovered ? BUCKET_LIST_HOVER_COLOR : BUCKET_LIST_COLOR;
    return isHovered ? "#3d4a5c" : "#253040";
  }
  return isHovered ? "#3d4a5c" : "#1e293b";
}

function getStateFill(isSelected: boolean, isHovered: boolean, isVisited: boolean, isBucketList: boolean) {
  if (isSelected) return SELECTED_COLOR;
  if (isVisited) return isHovered ? US_STATE_HOVER_COLOR : US_STATE_COLOR + "cc";
  if (isBucketList) return isHovered ? BUCKET_LIST_HOVER_COLOR : BUCKET_LIST_COLOR;
  return isHovered ? "#3d4a5c" : "#253040";
}

function getProvinceFill(isSelected: boolean, isHovered: boolean, isVisited: boolean, isBucketList: boolean) {
  if (isSelected) return SELECTED_COLOR;
  if (isVisited) return isHovered ? CA_PROVINCE_HOVER_COLOR : CA_PROVINCE_COLOR + "cc";
  if (isBucketList) return isHovered ? BUCKET_LIST_HOVER_COLOR : BUCKET_LIST_COLOR;
  return isHovered ? "#3d4a5c" : "#253040";
}

// ─── Tooltip ─────────────────────────────────────────────────────────────────
// Mouse movement writes straight to the DOM, so it never re-renders React.

interface TooltipHandle {
  show(name: string, x: number, y: number): void;
  move(x: number, y: number): void;
  hide(): void;
}

function MapTooltip({ ref }: { ref: Ref<TooltipHandle> }) {
  const [name, setName] = useState("");
  const element = useRef<HTMLDivElement>(null);
  const position = useRef({ left: 0, top: 0 });
  useImperativeHandle(ref, () => {
    const move = (x: number, y: number) => {
      position.current = { left: x + 12, top: y - 36 };
      if (element.current) {
        element.current.style.left = `${position.current.left}px`;
        element.current.style.top = `${position.current.top}px`;
      }
    };
    return { show: (next, x, y) => { move(x, y); setName(next); }, move, hide: () => setName("") };
  }, []);
  if (!name) return null;
  return (
    <div
      ref={element}
      data-testid="map-tooltip"
      className="fixed z-50 pointer-events-none bg-slate-800 text-white text-sm px-3 py-1.5 rounded-lg shadow-xl border border-slate-600 font-medium whitespace-nowrap"
      style={position.current}
    >
      {name}
    </div>
  );
}

// ─── Memoized shapes ─────────────────────────────────────────────────────────

type ShapeStyle = Record<"default" | "hover" | "pressed", React.CSSProperties>;
const styleCache = new Map<string, ShapeStyle>();

/** Returns the same object for the same look, so memoized shapes can skip rendering. */
function shapeStyle(
  fill: string, hoverFill: string, stroke: string, hoverStroke: string,
  width: number, hoverWidth: number, dashed: boolean, cursor = "pointer",
): ShapeStyle {
  const key = [fill, hoverFill, stroke, hoverStroke, width, hoverWidth, dashed, cursor].join("|");
  let style = styleCache.get(key);
  if (!style) {
    style = {
      default: { fill, stroke, strokeWidth: width, strokeDasharray: dashed ? "3 2" : undefined, outline: "none", cursor, transition: "fill 0.15s" },
      hover: { fill: hoverFill, stroke: hoverStroke, strokeWidth: hoverWidth, outline: "none", cursor },
      pressed: { fill: SELECTED_COLOR, outline: "none" },
    };
    styleCache.set(key, style);
  }
  return style;
}

/** Stable callbacks shared by every shape. */
interface HoverHandlers {
  enter(name: string, evt: MouseEvent): void;
  move(evt: MouseEvent): void;
  leave(): void;
}

interface RegionProps<T> {
  geo: MapGeography;
  style: ShapeStyle;
  /** Tooltip text; shapes without one do not react to the pointer. */
  label?: string;
  target: T;
  onSelect: (target: T) => void;
  hover: HoverHandlers;
}

function RegionShape<T>({ geo, style, label, target, onSelect, hover }: RegionProps<T>) {
  return (
    <Geography
      geography={geo}
      onClick={() => { if (label) onSelect(target); }}
      onMouseEnter={(evt: MouseEvent) => { if (label) hover.enter(label, evt); }}
      onMouseMove={hover.move}
      onMouseLeave={hover.leave}
      style={style}
    />
  );
}
const Region = memo(RegionShape) as typeof RegionShape;

interface DotProps<T> {
  lng: number; lat: number; scale: number; label: string;
  radius: number; innerRadius: number; fill: string; ring: string; ringOpacity: number;
  target: T;
  onSelect: (target: T) => void;
  hover: HoverHandlers;
}

function DotShape<T>({ lng, lat, scale, label, radius, innerRadius, fill, ring, ringOpacity, target, onSelect, hover }: DotProps<T>) {
  return (
    <Marker coordinates={[lng, lat]}>
      <g
        transform={`scale(${scale})`}
        style={{ cursor: "pointer" }}
        onClick={(e) => { e.stopPropagation(); onSelect(target); }}
        onMouseEnter={(e) => hover.enter(label, e)}
        onMouseMove={hover.move}
        onMouseLeave={hover.leave}
      >
        <circle r={radius} fill={ring} opacity={ringOpacity} />
        <circle r={innerRadius} fill={fill} stroke={ring} strokeWidth={1} />
      </g>
    </Marker>
  );
}
const Dot = memo(DotShape) as typeof DotShape;

// ─── Map ─────────────────────────────────────────────────────────────────────

const PROJECTION = { scale: 130, center: [0, 20] as [number, number] };
const TCC_DOTS = TCC_DATA.filter(e => e.lng !== undefined && e.lat !== undefined && !TCC_US_STATE_ENTRIES.has(e.name));

interface Props {
  mapMode: "world" | "tcc";
  zoom: number;
  center: [number, number];
  onZoomChange: (zoom: number) => void;
  onCenterChange: (center: [number, number]) => void;
  selectedKey: string | null;
  selectedTccName: string | null;
  visitedCountries: Set<string>; visitedStates: Set<string>; visitedProvinces: Set<string>; tccVisited: Set<string>;
  bucketCountries: Set<string>; bucketStates: Set<string>; bucketProvinces: Set<string>; tccBucket: Set<string>;
  onCountry: (geo: MapGeography) => void;
  onState: (geo: MapGeography) => void;
  onProvince: (geo: MapGeography) => void;
  onMicrostate: (id: string) => void;
  onTcc: (entry: TccEntry) => void;
}

function MapCanvas({
  mapMode, zoom, center, onZoomChange, onCenterChange, selectedKey, selectedTccName,
  visitedCountries, visitedStates, visitedProvinces, tccVisited,
  bucketCountries, bucketStates, bucketProvinces, tccBucket,
  onCountry, onState, onProvince, onMicrostate, onTcc,
}: Props) {
  // Name under the pointer. Only dots and TCC shapes restyle from this.
  const [hovered, setHovered] = useState<string | null>(null);
  const tooltip = useRef<TooltipHandle>(null);
  const [hover] = useState<HoverHandlers>(() => ({
    enter: (name, evt) => { setHovered(name); tooltip.current?.show(name, evt.clientX, evt.clientY); },
    move: (evt) => tooltip.current?.move(evt.clientX, evt.clientY),
    leave: () => { setHovered(null); tooltip.current?.hide(); },
  }));
  // A shape removed by a mode switch never fires mouseleave.
  useEffect(() => hover.leave(), [mapMode, hover]);

  const handleMoveEnd = useCallback(({ zoom: z, coordinates }: { coordinates: [number, number]; zoom: number }) => {
    onZoomChange(z);
    onCenterChange(coordinates);
  }, [onZoomChange, onCenterChange]);

  const tccShape = (geo: MapGeography, entry: TccEntry, baseWidth: number, hoverWidth: number) => {
    const region = TCC_REGIONS[entry.region];
    const isSelected = selectedTccName === entry.name;
    const isVisited = tccVisited.has(entry.name);
    const isBucket = !isVisited && tccBucket.has(entry.name);
    const fill = isSelected ? SELECTED_COLOR
      : hovered === entry.name || isVisited ? region.color
      : isBucket ? BUCKET_LIST_COLOR : region.fillUnvisited;
    return (
      <Region
        key={geo.rsmKey} geo={geo} label={entry.name} target={entry} onSelect={onTcc} hover={hover}
        style={shapeStyle(
          fill, isSelected ? SELECTED_COLOR : region.color,
          isBucket ? BUCKET_LIST_STROKE : "#0f172a", isBucket ? BUCKET_LIST_STROKE : "#334155",
          isBucket ? 0.9 : baseWidth, isBucket ? 1 : hoverWidth, isBucket,
        )}
      />
    );
  };

  const regionShape = (
    geo: MapGeography, label: string, fill: (hovering: boolean) => string,
    isBucket: boolean, width: number, hoverWidth: number, onSelect: (geo: MapGeography) => void,
  ) => (
    <Region
      key={geo.rsmKey} geo={geo} label={label} target={geo} onSelect={onSelect} hover={hover}
      style={shapeStyle(
        fill(false), fill(true),
        isBucket ? BUCKET_LIST_STROKE : "#1e293b", isBucket ? BUCKET_LIST_STROKE : "#334155",
        isBucket ? 0.8 : width, isBucket ? 1 : hoverWidth, isBucket,
      )}
    />
  );

  const dotScale = 1 / zoom;

  return (
    <>
      <ComposableMap data-testid="map-canvas" projection="geoMercator" style={{ width: "100%", height: "100%" }} projectionConfig={PROJECTION}>
        <ZoomableGroup zoom={zoom} center={center} onMoveEnd={handleMoveEnd}>
          {mapMode === "tcc" && (
            <>
              {/* World shapes tinted by TCC region; the USA (840) is drawn by the states layer. */}
              <Geographies geography={WORLD_URL}>
                {({ geographies }: GeographiesRenderProps) =>
                  geographies.filter(geo => String(geo.id) !== "840").map((geo) => {
                    const entry = TCC_BY_GEO_ID.get(String(geo.id));
                    if (entry) return tccShape(geo, entry, 0.5, 0.7);
                    return (
                      <Region
                        key={geo.rsmKey} geo={geo} target={null} onSelect={() => {}} hover={hover}
                        style={shapeStyle("#1f2937", "#1f2937", "#1e293b", "#1e293b", 0.3, 0.3, false, "default")}
                      />
                    );
                  })
                }
              </Geographies>

              {/* Dots for entries without a polygon (small islands etc.) */}
              {TCC_DOTS.map((entry) => {
                const region = TCC_REGIONS[entry.region];
                const isSelected = selectedTccName === entry.name;
                const isVisited = tccVisited.has(entry.name);
                const isBucket = !isVisited && tccBucket.has(entry.name);
                return (
                  <Dot
                    key={`tcc-${entry.name}`} lng={entry.lng!} lat={entry.lat!} scale={dotScale} label={entry.name}
                    radius={hovered === entry.name || isSelected ? 5 : 3.5} innerRadius={hovered === entry.name || isSelected ? 3 : 2.2} ringOpacity={0.4}
                    fill={isSelected ? SELECTED_COLOR : isVisited ? region.color : isBucket ? BUCKET_LIST_COLOR : region.fillUnvisited}
                    ring={isSelected ? "#f59e0b" : isVisited ? region.color : isBucket ? BUCKET_LIST_STROKE : region.color}
                    target={entry} onSelect={onTcc} hover={hover}
                  />
                );
              })}

              {/* US states split the USA into Contiguous, Alaska and Hawaiian Islands. */}
              <Geographies geography={US_STATES_URL}>
                {({ geographies }: GeographiesRenderProps) =>
                  geographies.map((geo) => {
                    const fips = String(geo.id).padStart(2, "0");
                    const entry = TCC_BY_NAME.get(FIPS_TO_TCC_NAME[fips] ?? "United States (Contiguous)");
                    return entry ? tccShape(geo, entry, 0.4, 0.6) : null;
                  })
                }
              </Geographies>
            </>
          )}

          {mapMode === "world" && (
            <>
              {/* World countries, excluding US (840) and Canada (124) */}
              <Geographies geography={WORLD_URL}>
                {({ geographies }: GeographiesRenderProps) =>
                  geographies
                    .filter(geo => String(geo.id) !== "840" && String(geo.id) !== "124")
                    .map((geo) => {
                      const id = String(geo.id);
                      const isSelected = selectedKey === `country-${id}`;
                      const isVisited = visitedCountries.has(id);
                      const isBucket = !isVisited && bucketCountries.has(id);
                      return regionShape(geo, COUNTRY_DATA[id]?.name ?? "Unknown territory",
                        (h) => getCountryFill(id, isSelected, h, isVisited, isBucket), isBucket, 0.5, 0.7, onCountry);
                    })
                }
              </Geographies>

              <Geographies geography={US_STATES_URL}>
                {({ geographies }: GeographiesRenderProps) =>
                  geographies.map((geo) => {
                    const fips = String(geo.id).padStart(2, "0");
                    const isSelected = selectedKey === `state-${fips}`;
                    const isVisited = visitedStates.has(fips);
                    const isBucket = !isVisited && bucketStates.has(fips);
                    return regionShape(geo, US_STATE_DATA[fips]?.name ?? "Unknown State",
                      (h) => getStateFill(isSelected, h, isVisited, isBucket), isBucket, 0.4, 0.6, onState);
                  })
                }
              </Geographies>

              <Geographies geography={CA_PROVINCES_URL}>
                {({ geographies }: GeographiesRenderProps) =>
                  geographies.map((geo) => {
                    const name = geo.properties.name || geo.properties.NAME_1 || geo.properties.NAME || "";
                    const isSelected = selectedKey === `province-${name}`;
                    const isVisited = visitedProvinces.has(name);
                    const isBucket = !isVisited && bucketProvinces.has(name);
                    return regionShape(geo, name || "Canadian Province",
                      (h) => getProvinceFill(isSelected, h, isVisited, isBucket), isBucket, 0.4, 0.6, onProvince);
                  })
                }
              </Geographies>

              {MICROSTATE_MARKERS.map(({ id, coordinates }) => {
                const info = COUNTRY_DATA[id];
                if (!info) return null;
                const isSelected = selectedKey === `country-${id}`;
                const isVisited = visitedCountries.has(id);
                const isBucket = !isVisited && bucketCountries.has(id);
                const isHov = hovered === info.name;
                const continent = (CONTINENT_COLORS as Record<string, string>)[info.continent ?? ""] ?? "#94a3b8";
                return (
                  <Dot
                    key={id} lng={coordinates[0]} lat={coordinates[1]} scale={dotScale} label={info.name}
                    radius={isHov || isSelected ? 5 : 4} innerRadius={isHov || isSelected ? 3 : 2.5} ringOpacity={0.35}
                    fill={isSelected ? SELECTED_COLOR : isVisited ? continent : isBucket ? BUCKET_LIST_COLOR : (isHov ? "#475569" : "#334155")}
                    ring={isSelected ? "#f59e0b" : isVisited ? continent : isBucket ? BUCKET_LIST_STROKE : "#475569"}
                    target={id} onSelect={onMicrostate} hover={hover}
                  />
                );
              })}
            </>
          )}
        </ZoomableGroup>
      </ComposableMap>
      <MapTooltip ref={tooltip} />
    </>
  );
}

export default memo(MapCanvas);
