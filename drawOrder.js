// drawOrder.js
//
// Puts models' polygons in back-to-front drawing order. orderedPolygons() is the
// one entry point a draw loop needs; the rest of this file connects Model3D to
// the BSP tree in bsp.js and can be skipped when reading the rest of the library.
//
// A model with `bsp` set draws in its BSP tree's order, which is exact from any
// viewpoint. A model attached to a BSP model (through `parent`) is drawn inside
// that model's tree: its faces are sent down the tree each frame and cut on its
// planes, so it sorts exactly against each of the BSP model's faces, even where
// it's sunk into it (the treads mounted into the crawler's body). Every other
// model's faces are depth-sorted as before.

import { Face } from './face.js';
import { BSPTree } from './bsp.js';

// All the models' polygons, in back-to-front drawing order.
//
// What's left after attached models are drawn with their hosts is ordered as
// before: a BSP model's faces stay together, in its tree's order, placed by the
// depth of the model's centre; other models' faces are depth-sorted one by one.
// (Ordering separate models by their centres is only reliable for models that
// are well apart.)
export function orderedPolygons (models, camera) {
	const listed = new Set (models);
	// The outermost BSP model in the list that this one is attached to.
	const hostOf = model => {
		let host = null;
		for (let p = model.parent; p; p = p.parent) {
			if (listed.has (p) && p.bsp) {
				host = p;
			}
		}
		return host;
	};
	const guests = new Map ();	// host -> the models attached to it
	for (const model of models) {
		const host = hostOf (model);
		if (host) {
			if (!guests.has (host)) guests.set (host, []);
			guests.get (host).push (model);
		}
	}

	const items = [];
	for (const model of models) {
		if (hostOf (model)) {
			continue;	// drawn with its host
		}
		if (model.bsp) {
			const objects = (guests.get (model) ?? [])
				.filter (guest => guest.vertices.length)
				.map (guest => piecesIn (guest, model, camera));
			const polygons = bspPolygons (model, camera, objects);
			if (polygons.length) {
				items.push ({ depth: centerDepth (model, camera), polygons });
			}
		} else {
			for (const polygon of model.transformedPolygons (camera)) {
				items.push ({ depth: polygon.depth, polygons: [polygon] });
			}
		}
	}
	items.sort ((a, b) => a.depth - b.depth);
	return items.flatMap (item => item.polygons);
}

// A BSP model's visible polygons in its tree's order (Model3D.transformedPolygons
// hands off to this when `bsp` is set). `objects` are other models to draw among
// its faces, from piecesIn().
export function bspPolygons (model, camera, objects = []) {
	const tree = treeOf (model);
	const ordered = tree.ordered (eyeIn (model, camera), objects);

	// Project the tree's vertices and the other models' (cut) faces' points together.
	const points = tree.vertices.slice ();
	for (const p of ordered) {
		if (p.piece?.points) {
			p.offset = points.length;
			points.push (...p.piece.points.map (([x, y, z]) => [x, y, z, 1]));
		}
	}
	const projected = camera.projectPoints (model.localMatrix(), points);
	const view = lazyViewMatrix (model, camera);

	const polygons = [];
	for (const p of ordered) {
		let polygon;
		if (!p.piece) {
			polygon = faceFromRecord (model, p, projected, camera, view);
		} else if (p.piece.polygon) {
			polygon = p.piece.polygon;	// a billboard, already projected
		} else {
			const { points, hidden, fill, stroke } = p.piece;
			polygon = makeFace (projected.slice (p.offset, p.offset + points.length), hidden, fill, stroke);
		}
		if (polygon) {
			polygons.push (polygon);
		}
	}
	return polygons;
}

// The model's tree, built from its faces the first time it's needed. (Cached on
// the model; Model3D.invalidateBSP() drops it.)
function treeOf (model) {
	if (!model._bspTree) {
		model._bspTree = new BSPTree (model.vertices, polygonRecords (model));
		for (const { planeId, offset } of model._bspTree.warped) {
			console.warn (`Phosphor3D: face ${planeId} isn't flat (a vertex is ${offset.toFixed (3)} off its plane), so it may draw in the wrong order.`);
		}
	}
	return model._bspTree;
}

// The model's faces, faces2 and subfaces as polygon records for BSPTree (see the
// top of bsp.js). A face's planeId is its index among faces then faces2 (the
// numbering subfaces' "parent" uses); a subface shares its parent's.
function polygonRecords (model) {
	const record = (indices, hiddenEdges, extra) => {
		// Faces repeat the first vertex to close the outline; one that doesn't
		// leaves its closing edge unstroked.
		const closed = indices.length > 2 && indices[0] === indices[indices.length - 1];
		const ring = closed ? indices.slice (0, -1) : indices.slice ();
		const hidden = ring.map ((_, i) => (!closed && i === ring.length - 1) || (hiddenEdges?.includes (i) ?? false));
		return { ring, hidden, ...extra };
	};
	const records = [];
	model.faces.forEach ((indices, f) => {
		records.push (record (indices, null, { planeId: f, face: {} }));
	});
	model.faces2.forEach ((entry, f) => {
		records.push (record (entry.vertices, entry.hiddenEdges, {
			planeId: model.faces.length + f,
			face: entry,
			billboard: !!entry.billboard,
		}));
	});
	for (const entry of model.subfaces ?? []) {
		records.push (record (entry.vertices, entry.hiddenEdges, {
			planeId: entry.parent,
			face: entry,
			subface: true,
		}));
	}
	return records;
}

// This model's visible faces in its own tree's back-to-front order, given in
// `host`'s space, ready to be drawn inside the host's tree (BSPTree.ordered's
// `objects`). A model drawn this way gets a tree even if its `bsp` is off.
function piecesIn (model, host, camera) {
	const tree = treeOf (model);
	const toHost = transformInto (model, host);
	const view = lazyViewMatrix (model, camera);
	const pieces = [];
	for (const p of tree.ordered (eyeIn (model, camera))) {
		if (p.billboard) {
			// Can't be cut (it turns to face the camera), so it's placed by its centre.
			const polygon = faceFromRecord (model, p, null, camera, view);
			if (polygon) {
				pieces.push ({ center: toHost (average (p.ring.map (i => tree.vertices[i]))), polygon });
			}
		} else {
			pieces.push ({
				points: p.ring.map (i => toHost (tree.vertices[i])),
				hidden: p.hidden,
				fill: model._faceColor (p.face, 'fill'),
				stroke: model._faceColor (p.face, 'stroke'),
			});
		}
	}
	return { center: toHost (average (model.vertices)), pieces };
}

// A Face for one of the tree's polygon records; null if it can't be projected.
function faceFromRecord (model, p, projected, camera, view) {
	const fill = model._faceColor (p.face, 'fill');
	const stroke = model._faceColor (p.face, 'stroke');
	const vertices = p.billboard
		? model._billboardVertices (p.ring, view (), camera)
		: p.ring.map (i => projected[i]);
	return makeFace (vertices, p.hidden, fill, stroke);
}

// A Face from a ring of projected vertices (closed here by repeating the first)
// and per-edge hidden flags; null if any vertex didn't survive projection.
function makeFace (vertices, hidden, fill, stroke) {
	if (!vertices.every (vertex => vertex[3])) {
		return null;
	}
	const polygon = new Face();
	polygon.vertices = [...vertices, vertices[0]];
	const hiddenEdges = [];
	hidden?.forEach ((h, i) => h && hiddenEdges.push (i));
	polygon.hiddenEdges = hiddenEdges.length ? hiddenEdges : null;
	polygon.doublesided = true;	// the tree already left out faces turned away from the camera
	polygon.fill = fill;
	polygon.stroke = stroke;
	polygon.computeAverageDepth ();
	return polygon;
}

// Depth of the model's centre, on the same scale as Face.depth.
function centerDepth (model, camera) {
	return camera.projectPoints (model.localMatrix(), [[...average (model.vertices), 1]])[0][2];
}

// The camera's position in the model's space: the view-space origin, taken
// back through the inverse of the model-to-view transform.
function eyeIn (model, camera) {
	const m = model._viewMatrix (camera);
	m.invert ();
	const e = m.elements;
	return [e[12] / e[15], e[13] / e[15], e[14] / e[15]];
}

// A function taking points in `model`'s space into `other`'s: out through the
// model's transform, back in through the inverse of the other's.
function transformInto (model, other) {
	const m = model.localMatrix();
	const inverse = other.localMatrix();
	inverse.invert ();
	m.multiplyMatrix (inverse);
	const e = m.elements;
	return ([x, y, z]) => {
		const w = e[3] * x + e[7] * y + e[11] * z + e[15];
		return [
			(e[0] * x + e[4] * y + e[8] * z + e[12]) / w,
			(e[1] * x + e[5] * y + e[9] * z + e[13]) / w,
			(e[2] * x + e[6] * y + e[10] * z + e[14]) / w,
		];
	};
}

// The model-to-view matrix, built only if a billboard face asks for it.
function lazyViewMatrix (model, camera) {
	let matrix = null;
	return () => (matrix ??= model._viewMatrix (camera));
}

function average (points) {
	const c = [0, 0, 0];
	for (const p of points) {
		c[0] += p[0] / points.length;
		c[1] += p[1] / points.length;
		c[2] += p[2] / points.length;
	}
	return c;
}
