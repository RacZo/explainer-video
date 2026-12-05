import React, { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';

export interface KurzgesagtMaterialProps {
  color: string;
  shadowColor?: string;
  rimColor?: string;
  rimStrength?: number;
  rimPower?: number;
  lightDir?: [number, number, number];
  opacity?: number;
  transparent?: boolean;
  flatShading?: boolean;
  side?: THREE.Side;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormalDir;
  varying vec3 vWorldPos;
  varying float vViewDist;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vNormalDir = normalize(mat3(modelMatrix) * normal);
    vec4 mvPos = viewMatrix * worldPos;
    vViewDist = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uShadowColor;
  uniform vec3 uRimColor;
  uniform float uRimStrength;
  uniform float uRimPower;
  uniform vec3 uLightDir;
  uniform float uOpacity;
  uniform float uFlat;
  uniform float uHasFog;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;

  varying vec3 vNormalDir;
  varying vec3 vWorldPos;
  varying float vViewDist;

  void main() {
    vec3 N = uFlat > 0.5
      ? normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)))
      : normalize(vNormalDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uLightDir);

    float ndl = dot(N, L);
    float band1 = smoothstep(-0.18, 0.22, ndl);
    float band2 = smoothstep(0.62, 0.80, ndl) * 0.14;

    vec3 baseCol = mix(uShadowColor, uColor, band1);
    baseCol += uColor * band2;

    float fresnel = pow(1.0 - max(dot(N, V), 0.0), uRimPower);
    vec3 finalCol = baseCol + uRimColor * fresnel * uRimStrength;

    if (uHasFog > 0.5) {
      float fogFactor = smoothstep(uFogNear, uFogFar, vViewDist);
      finalCol = mix(finalCol, uFogColor, fogFactor * 0.72);
    }

    gl_FragColor = vec4(finalCol, uOpacity);
  }
`;

function deriveShadowHex(hex: string): string {
  const c = new THREE.Color(hex);
  c.offsetHSL(0.03, 0.06, -0.24);
  return `#${c.getHexString()}`;
}

export const KurzgesagtMaterial: React.FC<KurzgesagtMaterialProps> = ({
  color,
  shadowColor,
  rimColor = '#7CF3FF',
  rimStrength = 0.45,
  rimPower = 2.6,
  lightDir = [0.55, 0.78, 0.45],
  opacity = 1,
  transparent = false,
  flatShading = false,
  side = THREE.FrontSide,
}) => {
  const fog = useThree((state) => state.scene.fog);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        uniforms: {
          uColor: { value: new THREE.Color(color) },
          uShadowColor: { value: new THREE.Color(shadowColor ?? deriveShadowHex(color)) },
          uRimColor: { value: new THREE.Color(rimColor) },
          uRimStrength: { value: rimStrength },
          uRimPower: { value: rimPower },
          uLightDir: { value: new THREE.Vector3(...lightDir).normalize() },
          uOpacity: { value: opacity },
          uFlat: { value: flatShading ? 1.0 : 0.0 },
          uHasFog: { value: 0.0 },
          uFogColor: { value: new THREE.Color('#090D2E') },
          uFogNear: { value: 24.0 },
          uFogFar: { value: 70.0 },
        },
      }),
    [],
  );

  useEffect(() => () => material.dispose(), [material]);

  material.uniforms.uColor.value.set(color);
  material.uniforms.uShadowColor.value.set(shadowColor ?? deriveShadowHex(color));
  material.uniforms.uRimColor.value.set(rimColor);
  material.uniforms.uRimStrength.value = rimStrength;
  material.uniforms.uRimPower.value = rimPower;
  material.uniforms.uLightDir.value.set(...lightDir).normalize();
  material.uniforms.uOpacity.value = opacity;
  material.uniforms.uFlat.value = flatShading ? 1.0 : 0.0;
  material.transparent = transparent || opacity < 1;
  material.side = side;

  if (fog instanceof THREE.Fog) {
    material.uniforms.uHasFog.value = 1.0;
    material.uniforms.uFogColor.value.copy(fog.color);
    material.uniforms.uFogNear.value = fog.near;
    material.uniforms.uFogFar.value = fog.far;
  } else {
    material.uniforms.uHasFog.value = 0.0;
  }

  return <primitive object={material} attach="material" />;
};
