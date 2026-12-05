import React, { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';

export interface OrganicWaveSurfaceProps {
  t: number;
  position?: [number, number, number];
  width?: number;
  depth?: number;
  segmentsX?: number;
  segmentsZ?: number;
  deepColor?: string;
  midColor?: string;
  crestColor?: string;
  foamColor?: string;
}

const WAVE_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;

  varying float vHeight;
  varying vec3 vNormalDir;
  varying vec3 vWorldPos;
  varying float vViewDist;

  float waveAt(float x, float y, float time) {
    float w1 = sin(x * 0.48 + time * 2.1) * 0.22;
    float w2 = cos(y * 0.56 - time * 1.7) * 0.17;
    float w3 = sin((x + y) * 0.34 + time * 1.4) * 0.13;
    return w1 + w2 + w3;
  }

  void main() {
    vec3 pos = position;
    float h = waveAt(pos.x, pos.y, uTime);
    pos.z += h;

    // Analytical finite-difference normal in plane local space
    float eps = 0.12;
    float hx = waveAt(pos.x + eps, pos.y, uTime) - h;
    float hy = waveAt(pos.x, pos.y + eps, uTime) - h;
    vec3 localNormal = normalize(vec3(-hx / eps, -hy / eps, 1.0));

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vHeight = h;
    vWorldPos = worldPos.xyz;
    vNormalDir = normalize(mat3(modelMatrix) * localNormal);

    vec4 mvPos = viewMatrix * worldPos;
    vViewDist = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const WAVE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uDeepColor;
  uniform vec3 uMidColor;
  uniform vec3 uCrestColor;
  uniform vec3 uFoamColor;
  uniform float uHasFog;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;

  varying float vHeight;
  varying vec3 vNormalDir;
  varying vec3 vWorldPos;
  varying float vViewDist;

  void main() {
    vec3 N = normalize(vNormalDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(vec3(0.45, 0.82, 0.36));

    float hNorm = clamp((vHeight + 0.46) / 0.92, 0.0, 1.0);
    float ndl = smoothstep(-0.1, 0.75, dot(N, L));

    vec3 col = mix(uDeepColor, uMidColor, smoothstep(0.18, 0.58, hNorm));
    col = mix(col, uCrestColor, smoothstep(0.56, 0.84, hNorm) * (0.65 + 0.35 * ndl));
    float foamMask = smoothstep(0.84, 0.96, hNorm);
    col = mix(col, uFoamColor, foamMask * 0.78);

    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col += uCrestColor * fresnel * 0.28;

    if (uHasFog > 0.5) {
      float fogFactor = smoothstep(uFogNear, uFogFar, vViewDist);
      col = mix(col, uFogColor, fogFactor * 0.72);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export const OrganicWaveSurface: React.FC<OrganicWaveSurfaceProps> = ({
  t,
  position = [0, -2.1, 0],
  width = 26,
  depth = 20,
  segmentsX = 48,
  segmentsZ = 36,
  deepColor = '#0B4DA2',
  midColor = '#1296D8',
  crestColor = '#38E8FF',
  foamColor = '#E6FBFF',
}) => {
  const fog = useThree((state) => state.scene.fog);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: WAVE_VERTEX_SHADER,
        fragmentShader: WAVE_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: t },
          uDeepColor: { value: new THREE.Color(deepColor) },
          uMidColor: { value: new THREE.Color(midColor) },
          uCrestColor: { value: new THREE.Color(crestColor) },
          uFoamColor: { value: new THREE.Color(foamColor) },
          uHasFog: { value: 0.0 },
          uFogColor: { value: new THREE.Color('#090D2E') },
          uFogNear: { value: 24.0 },
          uFogFar: { value: 70.0 },
        },
      }),
    [],
  );

  useEffect(() => () => material.dispose(), [material]);

  material.uniforms.uTime.value = t;
  material.uniforms.uDeepColor.value.set(deepColor);
  material.uniforms.uMidColor.value.set(midColor);
  material.uniforms.uCrestColor.value.set(crestColor);
  material.uniforms.uFoamColor.value.set(foamColor);

  if (fog instanceof THREE.Fog) {
    material.uniforms.uHasFog.value = 1.0;
    material.uniforms.uFogColor.value.copy(fog.color);
    material.uniforms.uFogNear.value = fog.near;
    material.uniforms.uFogFar.value = fog.far;
  } else {
    material.uniforms.uHasFog.value = 0.0;
  }

  return (
    <mesh position={position} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[width, depth, segmentsX, segmentsZ]} />
      <primitive object={material} attach="material" />
    </mesh>
  );
};
