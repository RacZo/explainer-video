# Explainer Video Styles Guide (10 Curated Styles)

Adapted from **Yum Yum Videos — "14 Explainer Video Styles"** for procedural continuous motion graphics in Remotion + Three.js + SVG. Every style keeps the camera moving and transitions objects fluidly—never static PowerPoint slides.

| Style ID | Name | Best For | Key Technique |
| :--- | :--- | :--- | :--- |
| `kurzgesagt-3d` *(default)* | Stylized 3D / Kurzgesagt | Science, space, bio, macro systems | `<KurzgesagtMaterial>`, `<OrganicWaveSurface>`, `ExtrudeGeometry`, `<CameraRig>` |
| `2.5d-parallax` | 2.5D Parallax | Layered storytelling, product ecosystems | 2D vector/SVG planes staggered along Z-depth with parallax camera pans |
| `isometric` | Isometric Style | Cloud/infra, architecture, product cutaways | Elevated ~30° `<CameraRig>` (`fov: 28–34`) gliding over extruded blocks |
| `motion-graphics` | Motion Graphics | SaaS, finance, B2B metrics, abstract systems | Geometric morphs, spring-scaled shapes, animated data paths |
| `2d-storytelling` | 2D Character & Scene | Human stories, onboarding, customer journeys | Flat articulated SVG characters/props on a continuous panning canvas |
| `whiteboard` | Whiteboard Animation | Tutorials, math/logic, step-by-step concepts | `#FAF9F6` canvas, SVG `strokeDashoffset` ink drawing, panning camera |
| `kinetic-typography` | Kinetic Typography | Quotes, hooks, stats, fast-paced explainers | Word-timestamped scale slams & morphs locked to `captions.json` |
| `comic-book` | Comic Style | Punchy narratives, comparisons, playful brands | Bold ink strokes, halftone dot patterns, comic-panel camera whip-pans |
| `claymation-stopmotion` | Claymation / Stop Motion | Tactile metaphors, craft brands | Soft matte rounded 3D forms stepped at ~10 fps (`Math.floor(frame / 3) * 3`) |
| `mixed-media-collage` | Mixed Media / Collage | Software/UI demos, editorial essays | Drop-shadowed paper cutouts, UI mockups, hybrid 2D + 3D depth |
