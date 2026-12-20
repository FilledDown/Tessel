# Tessel

A voxel engine that runs in the browser, written from scratch on WebGL2. No libraries, no build step, about 1,300 lines.

[Play it here](https://tessel-voxel.vercel.app/). You need a keyboard and mouse.

### what's in it
Chunks are 32³, stacked 4 high, and they stream in on worker threads. A pool of module workers (cores minus one, capped at 6) generates and meshes them nearest first while you move, and the main thread only uploads finished buffers, so walking never hitches on generation.

Meshing is greedy with baked ambient occlusion. Faces only merge when they share a block type and all four corner AO values. Merging on block type alone smears one corner's shadow across the whole quad. Each quad also picks which diagonal to split on by comparing the AO sums, otherwise the shading creases.

Every face gets a sky light value from 0 to 15 based on how far it sits under the highest solid block in its column, so caves go dark a few blocks in while an open shaft stays lit. It isn't a real flood fill, just one height per column, built from the terrain function for new chunks and from an actual scan when you edit (tree trunks don't count as a roof). The shader scales it by the time of day and the sky fades through dusk into night. Hold T to fast forward.

A vertex is 8 bytes. Position, face, AO, sky light, texture layer and tiling UVs are packed into two `uint32`s and unpacked in the vertex shader. UVs are in block units and the texture array repeats, so a 12×5 quad tiles its texture 12×5 times instead of stretching it.

The world is a pure function of the seed and the coordinates:
- domain-warped fBm for hills, with masked ridge noise on top for mountains
- spaghetti caves where two 3D simplex fields cross zero, plus a few big caverns
- coal veins, beaches at sea level, snow above 84, gravel and stone on steep slopes
- trees on a jittered 8×8 grid

Because any box of the world can be computed on its own, a worker makes the 1-block border the mesher needs by itself and never waits for neighbouring chunks. Trees that cross a chunk border come out the same on both sides.

Textures are one array of 16×16 layers painted in code at startup, so there are no image files. Chunks get frustum culled with planes pulled straight out of the view-projection matrix. Solid blocks draw front to back for early-z, then water draws back to front with blending and no depth writes, with its surface bobbing in the vertex shader. Fog is exponential-squared and changes colour underwater.

Picking walks the voxel grid with Amanatides and Woo's DDA. Breaking or placing a block remeshes its chunk plus every neighbour whose AO could change, which is up to 8 chunks at a corner. If a chunk is mid-job when you edit it, it gets flagged and remeshed again when the job comes back. Edits are kept per chunk so they survive unloading, and saved to IndexedDB (one record per seed) so they survive a reload too.

The player uses AABB collision resolved one axis at a time, with substeps so a fast fall can't tunnel through a one-block floor. You can sprint, swim and fly.

### numbers
Chrome on a desktop with 6 workers, seed `20261217`, view radius 8:

| | |
|---|---|
| chunks loaded | 968 |
| generate, average | 4.4 ms per chunk |
| mesh, average | 1.8 ms per chunk |
| triangles drawn | 0.6 to 0.8 M |
| GPU buffers | about 48 MB |
| frame rate | 144 fps (the monitor's cap) |

Press F3 in game to see these live.

### running it
Any static file server works. It just can't be opened as `file://` because of the module workers:

```
python -m http.server
```

then open http://localhost:8000. `?seed=123` picks a world and `?r=12` sets the view radius (3 to 16, or `[` and `]` in game).

Not really sure what to add, just a fun project
MIT licensed.
