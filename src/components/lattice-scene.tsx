"use client";
// A 3D lattice drawn like a blueprint. Points are integer combinations of a skewed ("bad") basis; the amber point is
// a target off the lattice, and the amber segment is its error vector to the nearest lattice point. Finding that
// nearest point is easy in 3 dimensions and believed hard in the hundreds of dimensions ML-DSA uses.
import { useEffect, useRef } from "react";
import * as THREE from "three";

const WHITE = new THREE.Color("#eef3fb");
const AMBER = new THREE.Color("#ffb020");

export default function LatticeScene({ className }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = window.innerWidth < 640;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.5 : 2));
    renderer.setClearColor(0x000000, 0);
    el.appendChild(renderer.domElement);
    renderer.domElement.setAttribute("aria-hidden", "true");

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    camera.position.set(0, 0, 15);

    const group = new THREE.Group();
    scene.add(group);

    // Skewed basis: the same lattice a good basis would describe, but hard to navigate.
    const b1 = new THREE.Vector3(1.6, 0.25, 0.1);
    const b2 = new THREE.Vector3(0.7, 1.45, -0.3);
    const b3 = new THREE.Vector3(-0.35, 0.55, 1.5);
    const R = small ? 2 : 3;
    const pts: THREE.Vector3[] = [];
    const key = (i: number, j: number, k: number) => `${i},${j},${k}`;
    const index = new Map<string, number>();
    for (let i = -R; i <= R; i++)
      for (let j = -R; j <= R; j++)
        for (let k = -R; k <= R; k++) {
          const p = b1.clone().multiplyScalar(i).add(b2.clone().multiplyScalar(j)).add(b3.clone().multiplyScalar(k));
          if (p.length() > 5.6) continue;
          index.set(key(i, j, k), pts.length);
          pts.push(p);
        }

    const disposables: { dispose(): void }[] = [];

    const pointGeo = new THREE.BufferGeometry().setFromPoints(pts);
    const pointMat = new THREE.PointsMaterial({ color: WHITE, size: small ? 0.09 : 0.075, sizeAttenuation: true, transparent: true, opacity: 0.95 });
    group.add(new THREE.Points(pointGeo, pointMat));
    disposables.push(pointGeo, pointMat);

    // Edges along each basis direction.
    const seg: THREE.Vector3[] = [];
    for (const [s, idx] of index) {
      const [i, j, k] = s.split(",").map(Number);
      for (const [di, dj, dk] of [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ]) {
        const n = index.get(key(i + di, j + dj, k + dk));
        if (n !== undefined) seg.push(pts[idx], pts[n]);
      }
    }
    const edgeGeo = new THREE.BufferGeometry().setFromPoints(seg);
    const edgeMat = new THREE.LineBasicMaterial({ color: WHITE, transparent: true, opacity: 0.16 });
    group.add(new THREE.LineSegments(edgeGeo, edgeMat));
    disposables.push(edgeGeo, edgeMat);

    // Basis vectors from the origin, heavier.
    const basisGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), b1, new THREE.Vector3(), b2, new THREE.Vector3(), b3]);
    const basisMat = new THREE.LineBasicMaterial({ color: WHITE, transparent: true, opacity: 0.85 });
    group.add(new THREE.LineSegments(basisGeo, basisMat));
    disposables.push(basisGeo, basisMat);

    // Target = lattice point + small error.
    const anchor = b1.clone().add(b2).sub(b3);
    const target = anchor.clone().add(new THREE.Vector3(0.38, -0.27, 0.31));
    const errGeo = new THREE.BufferGeometry().setFromPoints([anchor, target]);
    const errMat = new THREE.LineBasicMaterial({ color: AMBER });
    group.add(new THREE.LineSegments(errGeo, errMat));
    const tGeo = new THREE.SphereGeometry(0.11, 16, 12);
    const tMat = new THREE.MeshBasicMaterial({ color: AMBER });
    const tMesh = new THREE.Mesh(tGeo, tMat);
    tMesh.position.copy(target);
    group.add(tMesh);
    const ringGeo = new THREE.RingGeometry(0.22, 0.25, 40);
    const ringMat = new THREE.MeshBasicMaterial({ color: AMBER, side: THREE.DoubleSide, transparent: true, opacity: 0.8 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(target);
    group.add(ring);
    disposables.push(errGeo, errMat, tGeo, tMat, ringGeo, ringMat);

    group.rotation.set(-0.35, 0.6, 0.05);

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    const pointer = { x: 0, y: 0 };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      pointer.y = ((e.clientY - r.top) / r.height) * 2 - 1;
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(el);

    let raf = 0;
    let last = performance.now();
    let spin = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      spin += dt * 0.12;
      const ty = 0.6 + spin + pointer.x * 0.35;
      const tx = -0.35 + pointer.y * 0.25;
      group.rotation.y = THREE.MathUtils.damp(group.rotation.y, ty, 3, dt);
      group.rotation.x = THREE.MathUtils.damp(group.rotation.x, tx, 3, dt);
      ring.lookAt(camera.position.clone().applyMatrix4(group.matrixWorld.clone().invert()));
      const pulse = 1 + Math.sin(now / 420) * 0.18;
      ring.scale.setScalar(pulse);
      renderer.render(scene, camera);
    };
    if (reduce) {
      ring.lookAt(camera.position);
      renderer.render(scene, camera);
    } else raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("pointermove", onMove);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={host} className={className} />;
}
