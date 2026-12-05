"use client";

import { useEffect, useId, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { sampleTrack } from "../playback";
import type { PlaybackTrack, RouteSceneProps } from "../playbackTypes";

const WORLD_METERS = 40_075_016.686;
const MAX_LATITUDE = 85.05112878;
const MAX_TILE_COUNT = 36;

function mercatorX(longitude: number, anchor: number) {
  const x = (longitude + 180) / 360;
  return x + Math.round(anchor - x);
}

function mercatorY(latitude: number) {
  const radians = THREE.MathUtils.degToRad(Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude)));
  return (1 - Math.log(Math.tan(Math.PI / 4 + radians / 2)) / Math.PI) / 2;
}

function measureTracks(tracks: PlaybackTrack[]) {
  const first = tracks[0];
  if (!first) return null;
  const anchor = (first.startPosition[1] + 180) / 360;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const include = (latitude: number, longitude: number) => {
    const x = mercatorX(longitude, anchor);
    const y = mercatorY(latitude);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  };
  for (const track of tracks) {
    include(track.startPosition[0], track.startPosition[1]);
    for (const point of track.road) include(point[0], point[1]);
    for (const stop of track.stops) include(stop.position[0], stop.position[1]);
  }
  const originX = (minX + maxX) / 2;
  const originY = (minY + maxY) / 2;
  // A single local Mercator scale is used by the ground, roads, pins and trucks.
  const meters = WORLD_METERS / Math.cosh(Math.PI * (1 - 2 * originY));
  const width = (maxX - minX) * meters;
  const depth = (maxY - minY) * meters;
  const span = Math.max(width, depth, 800);
  const mapHalfWidth = Math.max(width * 0.65, span * 0.6, 1_500) / meters;
  const mapHalfDepth = Math.max(depth * 0.65, span * 0.6, 1_500) / meters;
  let zoom = 13;
  let tiles = 2 ** zoom;
  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;
  do {
    tiles = 2 ** zoom;
    left = Math.floor((originX - mapHalfWidth) * tiles) - 1;
    right = Math.floor((originX + mapHalfWidth) * tiles) + 1;
    top = Math.max(0, Math.floor((originY - mapHalfDepth) * tiles) - 1);
    bottom = Math.min(tiles - 1, Math.floor((originY + mapHalfDepth) * tiles) + 1);
    if ((right - left + 1) * (bottom - top + 1) <= MAX_TILE_COUNT || zoom === 0) break;
    zoom -= 1;
  } while (true);
  return { anchor, originX, originY, meters, width, depth, span, zoom, tiles, left, right, top, bottom };
}

type DriverVisual = {
  track: PlaybackTrack;
  truck: THREE.Group;
  label: HTMLSpanElement;
  leader: HTMLSpanElement;
  labelWidth: number;
  labelHeight: number;
  left: number;
  top: number;
  visible: boolean;
};

type StopVisual = {
  pin: THREE.Group;
  label: HTMLSpanElement;
};

export default function RouteScene(props: RouteSceneProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const instructionsId = useId();
  const [mapStatus, setMapStatus] = useState("Loading street map…");

  useEffect(() => {
    const stage = stageRef.current;
    const labels = labelsRef.current;
    if (!stage || !labels) return;
    const bounds = measureTracks(props.tracks);
    if (!bounds) {
      setMapStatus("No driver routes are available to preview.");
      return;
    }

    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const pendingImages = new Set<HTMLImageElement>();
    const listeners: (() => void)[] = [];
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 1, 1_000_000);
    let renderer: THREE.WebGLRenderer | undefined;
    let controls: OrbitControls | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let themeObserver: MutationObserver | undefined;
    let frameId = 0;
    let disposed = false;
    let failed = false;
    let ready = false;
    let dirty = true;
    let cameraDirty = true;
    let fitRequested = true;
    let manualCamera = false;
    let followSuspended = false;
    let seenFollowId = latest.current.followId;
    let seenFitRevision = latest.current.fitRevision;
    let lastTime = NaN;
    let width = 1;
    let height = 1;

    const geometry = <T extends THREE.BufferGeometry,>(value: T): T => {
      geometries.add(value);
      return value;
    };
    const material = <T extends THREE.Material,>(value: T): T => {
      materials.add(value);
      return value;
    };
    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frameId);
      frameId = 0;
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      for (const remove of listeners) remove();
      controls?.dispose();
      for (const image of pendingImages) {
        image.onload = null;
        image.onerror = null;
        image.removeAttribute("src");
      }
      pendingImages.clear();
      for (const texture of textures) texture.dispose();
      for (const value of geometries) value.dispose();
      for (const value of materials) value.dispose();
      scene.clear();
      labels.replaceChildren();
      if (renderer) {
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      }
    };
    const unavailable = (message: string) => {
      if (failed || disposed) return;
      failed = true;
      cleanup();
      latest.current.onUnavailable(message);
    };

    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });
      const activeRenderer = renderer;
      activeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      activeRenderer.outputColorSpace = THREE.SRGBColorSpace;
      const canvas = activeRenderer.domElement;
      canvas.className = "route-scene-canvas";
      canvas.tabIndex = 0;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "Interactive 3D street map showing driver trucks, road routes and all stops");
      canvas.setAttribute("aria-describedby", instructionsId);
      Object.assign(canvas.style, { display: "block", width: "100%", height: "100%", touchAction: "none" });
      stage.append(canvas);
      controls = new OrbitControls(camera, canvas);
      const orbit = controls;
      orbit.enableDamping = true;
      orbit.dampingFactor = 0.12;
      orbit.screenSpacePanning = false;
      orbit.minPolarAngle = 0.12;
      orbit.maxPolarAngle = 1.25;
      orbit.minDistance = Math.max(100, Math.min(bounds.span * 0.12, 1_500));

      const mapLeft = (bounds.left / bounds.tiles - bounds.originX) * bounds.meters;
      const mapRight = ((bounds.right + 1) / bounds.tiles - bounds.originX) * bounds.meters;
      const mapTop = (bounds.top / bounds.tiles - bounds.originY) * bounds.meters;
      const mapBottom = ((bounds.bottom + 1) / bounds.tiles - bounds.originY) * bounds.meters;
      const tileSize = bounds.meters / bounds.tiles;
      const groundMaterial = material(new THREE.MeshBasicMaterial({ depthWrite: false }));
      const ground = new THREE.Mesh(
        geometry(new THREE.PlaneGeometry(mapRight - mapLeft, mapBottom - mapTop)),
        groundMaterial,
      );
      ground.rotation.x = -Math.PI / 2;
      ground.position.set((mapLeft + mapRight) / 2, -0.5, (mapTop + mapBottom) / 2);
      scene.add(ground);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x64748b, 2));
      const light = new THREE.DirectionalLight(0xffffff, 2);
      light.position.set(-1, 3, 2);
      scene.add(light);

      const tileMaterials: THREE.MeshBasicMaterial[] = [];
      const background = new THREE.Color();
      const foreground = new THREE.Color();
      const tileTint = new THREE.Color();
      const syncTheme = () => {
        if (disposed) return;
        const style = getComputedStyle(stage.parentElement ?? stage);
        background.setStyle(style.backgroundColor);
        foreground.setStyle(style.color);
        scene.background = background;
        groundMaterial.color.copy(background).lerp(foreground, 0.05);
        const dark = background.r * 0.2126 + background.g * 0.7152 + background.b * 0.0722 < 0.18;
        tileTint.setRGB(dark ? 0.6 : 1, dark ? 0.65 : 1, dark ? 0.72 : 1);
        for (const tileMaterial of tileMaterials) tileMaterial.color.copy(tileTint);
        dirty = true;
      };
      syncTheme();
      themeObserver = new MutationObserver(syncTheme);
      for (let ancestor: HTMLElement | null = stage.parentElement; ancestor; ancestor = ancestor.parentElement) {
        themeObserver.observe(ancestor, { attributes: true, attributeFilter: ["class", "style", "data-theme", "data-color-scheme"] });
      }
      const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
      colorScheme.addEventListener("change", syncTheme);
      listeners.push(() => colorScheme.removeEventListener("change", syncTheme));

      const tileGeometry = geometry(new THREE.PlaneGeometry(tileSize, tileSize));
      const tileCount = (bounds.right - bounds.left + 1) * (bounds.bottom - bounds.top + 1);
      let completedTiles = 0;
      let failedTiles = 0;
      setMapStatus("Loading street map…");
      const finishTile = (image: HTMLImageElement, success: boolean) => {
        pendingImages.delete(image);
        image.onload = null;
        image.onerror = null;
        if (disposed) return;
        completedTiles += 1;
        if (!success) failedTiles += 1;
        if (failedTiles) {
          setMapStatus(failedTiles === tileCount
            ? "Street map could not load. Check your connection; road routes and stops are still shown."
            : "Some street-map tiles could not load. Road routes and stops are still shown.");
        } else if (completedTiles === tileCount) {
          setMapStatus("");
        }
        dirty = true;
      };
      // Fixed, bounded overview tiles: camera movement and playback never request tiles.
      for (let y = bounds.top; y <= bounds.bottom; y += 1) {
        for (let x = bounds.left; x <= bounds.right; x += 1) {
          const tileMaterial = material(new THREE.MeshBasicMaterial({ color: tileTint, toneMapped: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
          tileMaterials.push(tileMaterial);
          const tile = new THREE.Mesh(tileGeometry, tileMaterial);
          tile.rotation.x = -Math.PI / 2;
          tile.position.set(
            ((x + 0.5) / bounds.tiles - bounds.originX) * bounds.meters,
            0,
            ((y + 0.5) / bounds.tiles - bounds.originY) * bounds.meters,
          );
          // Keep unloaded tiles transparent to the themed flat ground, not fabricated roads.
          tile.visible = false;
          scene.add(tile);
          const image = new Image();
          image.crossOrigin = "anonymous";
          image.decoding = "async";
          image.onload = () => {
            if (disposed) return;
            const texture = new THREE.Texture(image);
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.anisotropy = Math.min(4, activeRenderer.capabilities.getMaxAnisotropy());
            texture.needsUpdate = true;
            textures.add(texture);
            tileMaterial.map = texture;
            tileMaterial.needsUpdate = true;
            tile.visible = true;
            finishTile(image, true);
          };
          image.onerror = () => finishTile(image, false);
          pendingImages.add(image);
          const wrappedX = ((x % bounds.tiles) + bounds.tiles) % bounds.tiles;
          image.src = `https://tile.openstreetmap.org/${bounds.zoom}/${wrappedX}/${y}.png`;
        }
      }

      const box = geometry(new THREE.BoxGeometry(1, 1, 1));
      const wheelGeometry = geometry(new THREE.CylinderGeometry(0.36, 0.36, 0.24, 8));
      const pinHead = geometry(new THREE.SphereGeometry(0.55, 10, 7));
      const pinStem = geometry(new THREE.CylinderGeometry(0.4, 0, 1.35, 8));
      const tireMaterial = material(new THREE.MeshLambertMaterial({ color: 0x17212e }));
      const glassMaterial = material(new THREE.MeshLambertMaterial({ color: 0x233b4c }));
      const trimMaterial = material(new THREE.MeshLambertMaterial({ color: 0xe2e8f0 }));
      const headlightMaterial = material(new THREE.MeshBasicMaterial({ color: 0xfff4bc }));
      const drivers: DriverVisual[] = [];
      const stops: StopVisual[] = [];
      const localX = (longitude: number) => (mercatorX(longitude, bounds.anchor) - bounds.originX) * bounds.meters;
      const localZ = (latitude: number) => (mercatorY(latitude) - bounds.originY) * bounds.meters;
      const addBox = (parent: THREE.Group, value: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
        const mesh = new THREE.Mesh(box, value);
        mesh.position.set(x, y, z);
        mesh.scale.set(sx, sy, sz);
        parent.add(mesh);
      };
      const routeHalfWidth = Math.max(2, bounds.span * 0.0015);
      for (const track of props.tracks) {
        const bodyMaterial = material(new THREE.MeshLambertMaterial({ color: track.color }));
        const pinMaterial = material(new THREE.MeshBasicMaterial({ color: track.color }));
        if (track.road.length > 1) {
          // An indexed ribbon follows the supplied road polyline exactly; no road is inferred.
          const positions = new Float32Array(track.road.length * 6);
          const indices = new Uint32Array((track.road.length - 1) * 6);
          for (let index = 0; index < track.road.length; index += 1) {
            const point = track.road[index];
            const previous = track.road[Math.max(0, index - 1)];
            const next = track.road[Math.min(track.road.length - 1, index + 1)];
            const x = localX(point[1]);
            const z = localZ(point[0]);
            let dx = localX(next[1]) - localX(previous[1]);
            let dz = localZ(next[0]) - localZ(previous[0]);
            if (dx === 0 && dz === 0) {
              dx = x - localX(previous[1]);
              dz = z - localZ(previous[0]);
            }
            const length = Math.hypot(dx, dz) || 1;
            const sideX = -dz / length * routeHalfWidth;
            const sideZ = dx / length * routeHalfWidth;
            const offset = index * 6;
            positions[offset] = x + sideX;
            positions[offset + 1] = 1.5;
            positions[offset + 2] = z + sideZ;
            positions[offset + 3] = x - sideX;
            positions[offset + 4] = 1.5;
            positions[offset + 5] = z - sideZ;
            if (index < track.road.length - 1) {
              const vertex = index * 2;
              const triangle = index * 6;
              indices[triangle] = vertex;
              indices[triangle + 1] = vertex + 1;
              indices[triangle + 2] = vertex + 2;
              indices[triangle + 3] = vertex + 1;
              indices[triangle + 4] = vertex + 3;
              indices[triangle + 5] = vertex + 2;
            }
          }
          const route = geometry(new THREE.BufferGeometry());
          route.setAttribute("position", new THREE.BufferAttribute(positions, 3));
          route.setIndex(new THREE.BufferAttribute(indices, 1));
          scene.add(new THREE.Mesh(route, material(new THREE.MeshBasicMaterial({
            color: track.color, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
          }))));
        }

        const truck = new THREE.Group();
        // Local forward is -Z (north); the cab, windshield and lamps make heading legible.
        addBox(truck, tireMaterial, 0, 0.54, 0, 1.65, 0.25, 3.65);
        addBox(truck, bodyMaterial, 0, 1.38, 0.55, 1.68, 1.5, 2.4);
        addBox(truck, bodyMaterial, 0, 1.02, -1.12, 1.62, 1.15, 1.12);
        addBox(truck, glassMaterial, 0, 1.34, -1.69, 1.36, 0.49, 0.025);
        addBox(truck, glassMaterial, -0.82, 1.34, -1.15, 0.025, 0.46, 0.73);
        addBox(truck, glassMaterial, 0.82, 1.34, -1.15, 0.025, 0.46, 0.73);
        addBox(truck, trimMaterial, 0, 0.56, -1.73, 1.7, 0.18, 0.13);
        addBox(truck, trimMaterial, 0, 1.38, 1.76, 1.46, 1.27, 0.025);
        addBox(truck, headlightMaterial, -0.56, 0.81, -1.75, 0.28, 0.19, 0.03);
        addBox(truck, headlightMaterial, 0.56, 0.81, -1.75, 0.28, 0.19, 0.03);
        for (const x of [-0.85, 0.85]) {
          for (const z of [-1.1, 1.12]) {
            const wheel = new THREE.Mesh(wheelGeometry, tireMaterial);
            wheel.rotation.z = Math.PI / 2;
            wheel.position.set(x, 0.36, z);
            truck.add(wheel);
          }
        }
        truck.position.set(localX(track.startPosition[1]), 2, localZ(track.startPosition[0]));
        scene.add(truck);
        const leader = document.createElement("span");
        leader.className = "route-scene-label-leader";
        leader.setAttribute("aria-hidden", "true");
        Object.assign(leader.style, { position: "absolute", height: "1px", background: track.color, transformOrigin: "0 50%", opacity: "0.75" });
        const label = document.createElement("span");
        label.className = "route-scene-driver-label";
        label.textContent = track.label;
        Object.assign(label.style, {
          position: "absolute", left: "0", top: "0", whiteSpace: "nowrap", font: "600 12px/18px system-ui, sans-serif",
          padding: "3px 7px", borderRadius: "6px", border: `2px solid ${track.color}`,
          background: "var(--surface, #fff)", color: "var(--text, #0f172a)", boxShadow: "0 1px 5px #0003", zIndex: "3",
          maxWidth: "calc(100% - 16px)", overflow: "hidden", textOverflow: "ellipsis",
        });
        label.title = track.label;
        labels.append(leader, label);
        drivers.push({ track, truck, label, leader, labelWidth: label.offsetWidth, labelHeight: label.offsetHeight, left: 0, top: 0, visible: false });

        for (let index = 0; index < track.stops.length; index += 1) {
          const stop = track.stops[index];
          const pin = new THREE.Group();
          const stem = new THREE.Mesh(pinStem, pinMaterial);
          stem.position.y = 0.675;
          const head = new THREE.Mesh(pinHead, pinMaterial);
          head.position.y = 1.55;
          pin.add(stem, head);
          pin.position.set(localX(stop.position[1]), 2, localZ(stop.position[0]));
          scene.add(pin);
          const stopLabel = document.createElement("span");
          stopLabel.className = "route-scene-stop-label";
          stopLabel.textContent = String(index + 1);
          stopLabel.title = `${track.label}: ${stop.label}`;
          stopLabel.setAttribute("role", "img");
          stopLabel.setAttribute("aria-label", stopLabel.title);
          stopLabel.tabIndex = 0;
          Object.assign(stopLabel.style, {
            position: "absolute", left: "0", top: "0", width: "18px", height: "18px", borderRadius: "50%",
            border: `2px solid ${track.color}`, background: "var(--surface, #fff)", color: "var(--text, #0f172a)",
            font: "700 10px/14px system-ui, sans-serif", textAlign: "center", boxSizing: "border-box", pointerEvents: "auto", zIndex: "2",
          });
          labels.append(stopLabel);
          stops.push({ pin, label: stopLabel });
        }
      }

      let followedDriver = drivers.find((driver) => driver.track.id === seenFollowId);
      const offset = new THREE.Vector3();
      const delta = new THREE.Vector3();
      const projected = new THREE.Vector3();
      const rightVector = new THREE.Vector3();
      const forwardVector = new THREE.Vector3();
      const spherical = new THREE.Spherical();
      const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
      const fitCamera = () => {
        const horizontalHalfFov = Math.atan(Math.tan(halfFov) * camera.aspect);
        const radius = Math.hypot(Math.max(bounds.width, 600), Math.max(bounds.depth, 600)) / 2;
        const distance = radius / Math.sin(Math.min(halfFov, horizontalHalfFov)) * 1.18;
        orbit.maxDistance = distance * 1.5;
        camera.near = Math.max(0.5, orbit.minDistance / 10);
        camera.far = Math.max(distance * 8, Math.hypot(mapRight - mapLeft, mapBottom - mapTop) * 3);
        camera.updateProjectionMatrix();
        orbit.enableDamping = false;
        orbit.update();
        orbit.target.set(0, 0, 0);
        camera.position.set(0, distance * 0.82, distance * 0.57236352);
        orbit.update();
        orbit.enableDamping = true;
        cameraDirty = true;
        dirty = true;
        fitRequested = false;
      };
      const onManualStart = () => {
        manualCamera = true;
        followSuspended = true;
      };
      const onCameraChange = () => {
        cameraDirty = true;
        dirty = true;
      };
      orbit.addEventListener("start", onManualStart);
      orbit.addEventListener("change", onCameraChange);
      listeners.push(() => {
        orbit.removeEventListener("start", onManualStart);
        orbit.removeEventListener("change", onCameraChange);
      });

      const onKeyDown = (event: KeyboardEvent) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", "_", "Home"].includes(event.key)) return;
        event.preventDefault();
        onManualStart();
        if (event.key === "Home") {
          fitCamera();
          return;
        }
        offset.copy(camera.position).sub(orbit.target);
        if (event.key.startsWith("Arrow") && event.shiftKey) {
          const step = offset.length() * 0.06;
          rightVector.setFromMatrixColumn(camera.matrix, 0).setY(0).normalize();
          camera.getWorldDirection(forwardVector).setY(0).normalize();
          delta.set(0, 0, 0);
          if (event.key === "ArrowLeft") delta.copy(rightVector).multiplyScalar(-step);
          if (event.key === "ArrowRight") delta.copy(rightVector).multiplyScalar(step);
          if (event.key === "ArrowUp") delta.copy(forwardVector).multiplyScalar(step);
          if (event.key === "ArrowDown") delta.copy(forwardVector).multiplyScalar(-step);
          camera.position.add(delta);
          orbit.target.add(delta);
        } else if (event.key.startsWith("Arrow")) {
          spherical.setFromVector3(offset);
          if (event.key === "ArrowLeft") spherical.theta -= 0.12;
          if (event.key === "ArrowRight") spherical.theta += 0.12;
          if (event.key === "ArrowUp") spherical.phi -= 0.1;
          if (event.key === "ArrowDown") spherical.phi += 0.1;
          spherical.phi = THREE.MathUtils.clamp(spherical.phi, orbit.minPolarAngle, orbit.maxPolarAngle);
          camera.position.copy(orbit.target).add(offset.setFromSpherical(spherical));
        } else {
          const factor = event.key === "+" || event.key === "=" ? 0.85 : 1 / 0.85;
          offset.setLength(THREE.MathUtils.clamp(offset.length() * factor, orbit.minDistance, orbit.maxDistance));
          camera.position.copy(orbit.target).add(offset);
        }
        orbit.update();
        onCameraChange();
      };
      canvas.addEventListener("keydown", onKeyDown);
      listeners.push(() => canvas.removeEventListener("keydown", onKeyDown));

      const resize = () => {
        if (disposed) return;
        width = Math.max(1, stage.clientWidth);
        height = Math.max(1, stage.clientHeight);
        activeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        activeRenderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        for (const driver of drivers) {
          driver.labelWidth = driver.label.offsetWidth || driver.labelWidth;
          driver.labelHeight = driver.label.offsetHeight || driver.labelHeight;
        }
        if (!manualCamera) fitRequested = true;
        cameraDirty = true;
        dirty = true;
      };
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(stage);
      resize();

      const scaleAt = (position: THREE.Vector3, pixels: number) => {
        projected.copy(position).applyMatrix4(camera.matrixWorldInverse);
        return Math.max(1, -projected.z * 2 * Math.tan(halfFov) / height * pixels);
      };
      const positionLabels = () => {
        for (let index = 0; index < drivers.length; index += 1) {
          const driver = drivers[index];
          driver.truck.scale.setScalar(scaleAt(driver.truck.position, 8));
          projected.copy(driver.truck.position);
          projected.y += 2.5 * driver.truck.scale.x;
          projected.project(camera);
          const anchorX = (projected.x + 1) * width / 2;
          const anchorY = (1 - projected.y) * height / 2;
          driver.visible = projected.z >= -1 && projected.z <= 1 && anchorX >= 0 && anchorX <= width && anchorY >= 0 && anchorY <= height;
          driver.label.hidden = !driver.visible;
          driver.leader.hidden = !driver.visible;
          if (!driver.visible) continue;
          const labelWidth = Math.min(driver.labelWidth, Math.max(1, width - 16));
          const labelHeight = driver.labelHeight;
          let left = THREE.MathUtils.clamp(anchorX - labelWidth / 2, 8, Math.max(8, width - labelWidth - 8));
          let top = Math.max(8, anchorY - labelHeight - 7);
          // Fan co-located depot labels apart without measuring layout on animation frames.
          for (let attempt = 0; attempt < drivers.length * 2; attempt += 1) {
            let collision = false;
            for (let previous = 0; previous < index; previous += 1) {
              const other = drivers[previous];
              if (!other.visible || left + labelWidth + 3 <= other.left || left >= other.left + other.labelWidth + 3 || top + labelHeight + 3 <= other.top || top >= other.top + other.labelHeight + 3) continue;
              top = other.top - labelHeight - 4;
              if (top < 8) {
                top = other.top + other.labelHeight + 4;
                left = other.left + other.labelWidth + 6;
                if (left + labelWidth > width - 8) left = Math.max(8, other.left - labelWidth - 6);
              }
              collision = true;
              break;
            }
            if (!collision) break;
          }
          top = THREE.MathUtils.clamp(top, 8, Math.max(8, height - labelHeight - 8));
          driver.left = left;
          driver.top = top;
          driver.label.style.transform = `translate(${left}px, ${top}px)`;
          const endX = left + labelWidth / 2;
          const endY = top + labelHeight;
          driver.leader.style.left = `${anchorX}px`;
          driver.leader.style.top = `${anchorY}px`;
          driver.leader.style.width = `${Math.hypot(endX - anchorX, endY - anchorY)}px`;
          driver.leader.style.transform = `rotate(${Math.atan2(endY - anchorY, endX - anchorX)}rad)`;
        }
      };
      const positionStops = () => {
        for (const stop of stops) {
          stop.pin.scale.setScalar(scaleAt(stop.pin.position, 5));
          projected.copy(stop.pin.position);
          projected.y += 1.55 * stop.pin.scale.x;
          projected.project(camera);
          const x = (projected.x + 1) * width / 2;
          const y = (1 - projected.y) * height / 2;
          stop.label.hidden = projected.z < -1 || projected.z > 1 || x < 0 || x > width || y < 0 || y > height;
          if (!stop.label.hidden) stop.label.style.transform = `translate(${x - 9}px, ${y - 9}px)`;
        }
      };
      const animate = () => {
        frameId = 0;
        if (disposed || failed || document.hidden) return;
        try {
          const current = latest.current;
          if (seenFollowId !== current.followId) {
            followedDriver = undefined;
            for (const driver of drivers) {
              if (driver.track.id === current.followId) {
                followedDriver = driver;
                break;
              }
            }
            seenFollowId = current.followId;
            followSuspended = false;
            dirty = true;
          }
          if (seenFitRevision !== current.fitRevision) {
            seenFitRevision = current.fitRevision;
            manualCamera = false;
            fitRequested = true;
          }
          if (fitRequested) fitCamera();
          const time = current.timeRef.current;
          let moved = false;
          if (time !== lastTime) {
            lastTime = time;
            for (const driver of drivers) {
              const pose = sampleTrack(driver.track, time);
              const x = localX(pose.position[1]);
              const z = localZ(pose.position[0]);
              if (driver.truck.position.x !== x || driver.truck.position.z !== z || driver.truck.rotation.y !== -pose.bearing) {
                driver.truck.position.x = x;
                driver.truck.position.z = z;
                driver.truck.rotation.y = -pose.bearing;
                moved = true;
              }
            }
          }
          if (followedDriver && !followSuspended) {
            delta.set(followedDriver.truck.position.x - orbit.target.x, -orbit.target.y, followedDriver.truck.position.z - orbit.target.z);
            if (delta.lengthSq() > 0.000001) {
              camera.position.add(delta);
              orbit.target.add(delta);
              cameraDirty = true;
            }
          }
          orbit.update();
          // Keep panning on the finite, already-loaded ground without requesting more tiles.
          delta.set(
            THREE.MathUtils.clamp(orbit.target.x, mapLeft, mapRight) - orbit.target.x,
            -orbit.target.y,
            THREE.MathUtils.clamp(orbit.target.z, mapTop, mapBottom) - orbit.target.z,
          );
          if (delta.lengthSq() > 0.000001) {
            camera.position.add(delta);
            orbit.target.add(delta);
            cameraDirty = true;
          }
          if (dirty || moved || cameraDirty) {
            camera.updateMatrixWorld();
            positionLabels();
            if (cameraDirty) positionStops();
            activeRenderer.render(scene, camera);
            if (activeRenderer.getContext().isContextLost()) {
              unavailable("The 3D graphics context was lost. Reload the preview or switch to the 2D map.");
              return;
            }
            dirty = false;
            cameraDirty = false;
            if (!ready) {
              ready = true;
              current.onReady();
            }
          }
          if (!disposed && !failed) frameId = requestAnimationFrame(animate);
        } catch {
          unavailable("The 3D preview could not render. Try reloading with hardware acceleration enabled, or use the 2D map.");
        }
      };
      const onVisibility = () => {
        cancelAnimationFrame(frameId);
        frameId = 0;
        if (!document.hidden && !disposed && !failed) {
          dirty = true;
          frameId = requestAnimationFrame(animate);
        }
      };
      const onContextLost = (event: Event) => {
        event.preventDefault();
        unavailable("The 3D graphics context was lost. Reload the preview or switch to the 2D map.");
      };
      canvas.addEventListener("webglcontextlost", onContextLost);
      document.addEventListener("visibilitychange", onVisibility);
      listeners.push(() => {
        canvas.removeEventListener("webglcontextlost", onContextLost);
        document.removeEventListener("visibilitychange", onVisibility);
      });
      if (!document.hidden) frameId = requestAnimationFrame(animate);
    } catch {
      unavailable("3D preview is unavailable. Enable WebGL and hardware acceleration in your browser, reload, or use the 2D map.");
    }
    return cleanup;
  }, [props.tracks, instructionsId]);

  return (
    <div
      className="route-scene"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "hidden", background: "var(--surface, #f8fafc)", color: "var(--text, #0f172a)" }}
    >
      <div ref={stageRef} className="route-scene-stage" style={{ position: "absolute", inset: 0 }} />
      <div ref={labelsRef} className="route-scene-labels" style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }} />
      <span id={instructionsId} style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" }}>
        Drag to orbit, right-drag to pan, and scroll to zoom. With the map focused, use arrow keys to orbit,
        Shift and arrow keys to pan, plus and minus to zoom, and Home to fit all routes. Manual camera movement suspends driver following until following is selected again.
      </span>
      {mapStatus && (
        <div
          className="route-scene-map-status"
          role="status"
          style={{ position: "absolute", left: 12, right: 12, bottom: 12, zIndex: 4, width: "fit-content", maxWidth: "calc(100% - 24px)", padding: "6px 10px", borderRadius: 6, border: "1px solid var(--border, #cbd5e1)", background: "var(--surface, #fff)", color: "var(--text, #0f172a)", fontSize: 12, pointerEvents: "none" }}
        >
          {mapStatus}
        </div>
      )}
    </div>
  );
}
