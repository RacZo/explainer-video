import { registerRoot } from 'remotion';
import { createRemotionRoot } from './kit/createRoot';
import { defaultManifest, DefaultWorld } from './kit/defaultDemo';

registerRoot(createRemotionRoot({ World: DefaultWorld, defaultManifest }));
