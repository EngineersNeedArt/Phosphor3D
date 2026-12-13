// model3d.js

import { Matrix4 } from './matrix4.js';
import { Face } from './face.js';
import { BSPTree } from './bsp.js';

export class Model3D {
	x = 0;
	y = 0;
	z = 0;
	scale = 1;
	xRot = 0;
	yRot = 0;
	zRot = 0;
	stroke = null;
	fill = null;
	parent = null;
	// When true, the model's faces are drawn in the order given by a BSP tree
	// (see bsp.js) instead of being depth-sorted: exact, at the cost of building
	// the tree once. Turn on with "bsp": true in the model's JSON or by setting it.
	// The tree is built from the vertices and faces the first time the model is
	// drawn; call invalidateBSP() if you change them after that.
	bsp = false;
	
	constructor() {
		this.vertices = [];
		this.faces = [];
		this.faces2 = [];
		this.subfaces = null;
		this._bspTree = null;
	}
	
	initFromJSONData (jsonData) {
		if (jsonData.vertices) {
			this.vertices = jsonData.vertices.slice();
		}
		if (jsonData.faces2) {
			this.faces2 = jsonData.faces2.slice();
		} else if (jsonData.faces) {
			this.faces = jsonData.faces.slice();
		}
		if (jsonData.subfaces) {
			this.subfaces = jsonData.subfaces.slice();
		}
		
		this.x = jsonData.x;
		this.y = jsonData.y;
		this.z = jsonData.z;	
		this.scale = jsonData.scale;
		this.xRot = jsonData.xRot;
		this.yRot = jsonData.yRot;
		this.zRot = jsonData.zRot;
		this.fill = jsonData.fill;
		this.stroke = jsonData.stroke;
		this.bsp = jsonData.bsp ?? this.bsp;
		this._bspTree = null;
	}
	
	invalidateBSP () {
		this._bspTree = null;
	}
	
	_wrapAngle(angle) {
		if ((angle < 0) || (angle > 2 * Math.PI)) {
			angle = angle % (2 * Math.PI);
			if (angle < 0) {
				angle += 2 * Math.PI;
			}
		}
		return angle;
	}
	
	localMatrix () {
		let m = new Matrix4();
		m.scale (this.scale, this.scale, this.scale);
		m.rotateX (this.xRot);
		m.rotateY (this.yRot);
		m.rotateZ (this.zRot);
		m.translate (this.x, this.y, this.z);
		if (this.parent) {
			m.multiplyMatrix(this.parent.localMatrix());
		}
		return m;
	}
	
	// A face is only safe to build/draw/sort if every vertex it references
	// survived projection (see Matrix4.multiplyPoints -- points at or behind
	// the camera are flagged invalid rather than producing garbage coordinates).
	_allVerticesValid (indices, projectedVertices) {
		for (let i = 0; i < indices.length; i++) {
			if (!projectedVertices[indices[i]][3]) {
				return false;
			}
		}
		return true;
	}
	
	// A faces2 entry or subface may set its own "fill" and/or "stroke" (null for
	// none); otherwise it uses the model's.
	_faceColor (face, key) {
		return key in face ? face[key] : this[key];
	}
	
	// Model space to view space: the model's transform (and its parents'), then
	// the camera's, but not the perspective.
	_viewMatrix (camera) {
		const m = this.localMatrix();
		m.multiplyMatrix(camera._getCameraTransform());
		return m;
	}
	
	// A billboard face always turns its full face to the camera, like a sprite.
	// Only the face's centre (the average of its vertices) goes through the model's
	// rotation; the vertices' x/y offsets from that centre are then laid out flat
	// in view space, parallel to the screen, so one 20-sided circle can stand in
	// for a sphere. Offsets are scaled by the model's (and its parents') scale.
	// The polygon reads as it would for an unrotated model seen by an unrotated
	// camera. Vertices' z offsets are ignored: the face is flat, at the centre's depth.
	_billboardVertices (indices, viewMatrix, camera) {
		// Faces repeat the first vertex to close the outline; don't count it twice.
		const closed = indices.length > 2 && indices[0] === indices[indices.length - 1];
		const unique = closed ? indices.slice(0, -1) : indices;
		const center = [0, 0, 0, 1];
		for (const i of unique) {
			center[0] += this.vertices[i][0] / unique.length;
			center[1] += this.vertices[i][1] / unique.length;
			center[2] += this.vertices[i][2] / unique.length;
		}
		// (Not multiplyPoints: it flags any point without perspective's negative w as invalid.)
		const e = viewMatrix.elements;
		const [x, y, z] = center;
		const cx = e[0] * x + e[4] * y + e[8] * z + e[12];
		const cy = e[1] * x + e[5] * y + e[9] * z + e[13];
		const cz = e[2] * x + e[6] * y + e[10] * z + e[14];
		const scale = Math.hypot(e[0], e[1], e[2]);
		const viewPoints = indices.map(i => [
			cx + (this.vertices[i][0] - center[0]) * scale,
			cy + (this.vertices[i][1] - center[1]) * scale,
			cz,
			1,
		]);
		return camera.projectViewPoints(viewPoints);
	}
	
	// The model's faces, faces2 and subfaces as polygon records for BSPTree. A face's
	// planeId is its index among faces then faces2 (the numbering subfaces' "parent"
	// uses); a subface shares its parent's.
	_bspPolygons () {
		const record = (indices, hiddenEdges, extra) => {
			// Faces repeat the first vertex to close the outline; one that doesn't
			// leaves its closing edge unstroked.
			const closed = indices.length > 2 && indices[0] === indices[indices.length - 1];
			const ring = closed ? indices.slice (0, -1) : indices.slice ();
			const hidden = ring.map ((_, i) => (!closed && i === ring.length - 1) || (hiddenEdges?.includes (i) ?? false));
			return { ring, hidden, indices, ...extra };
		};
		const polygons = [];
		this.faces.forEach ((indices, f) => {
			polygons.push (record (indices, null, { planeId: f, face: {}, plain: true }));
		});
		this.faces2.forEach ((entry, f) => {
			polygons.push (record (entry.vertices, entry.hiddenEdges, {
				planeId: this.faces.length + f,
				face: entry,
				billboard: !!entry.billboard,
			}));
		});
		for (const entry of this.subfaces ?? []) {
			polygons.push (record (entry.vertices, entry.hiddenEdges, {
				planeId: entry.parent,
				face: entry,
				subface: true,
			}));
		}
		return polygons;
	}

	// The camera's position in model space: the view-space origin, taken back
	// through the inverse of the model-to-view transform.
	_eyeInModelSpace (camera) {
		const m = this._viewMatrix (camera);
		m.invert ();
		const e = m.elements;
		return [e[12] / e[15], e[13] / e[15], e[14] / e[15]];
	}

	// A Face to draw for one of the tree's polygon records, or null if it can't be
	// projected. `projected` holds the tree's vertices, projected.
	_faceFromRecord (p, projected, camera, viewMatrix) {
		const polygon = new Face();
		if (p.billboard) {
			polygon.vertices = this._billboardVertices (p.indices, viewMatrix (), camera);
			if (!polygon.vertices.every (vertex => vertex[3])) {
				return null;
			}
			polygon.hiddenEdges = p.face.hiddenEdges ?? null;
		} else {
			if (!p.ring.every (i => projected[i][3])) {
				return null;
			}
			polygon.vertices = [...p.ring, p.ring[0]].map (i => projected[i]);
			polygon.hiddenEdges = Model3D._hiddenEdges (p.hidden);
		}
		// The tree already left out faces turned away from the camera.
		polygon.doublesided = true;
		polygon.fill = p.plain ? this.fill : this._faceColor (p.face, 'fill');
		polygon.stroke = p.plain ? this.stroke : this._faceColor (p.face, 'stroke');
		polygon.computeAverageDepth ();
		return polygon;
	}
	
	// Per-edge hidden flags to Face.hiddenEdges (positions in a closed outline).
	static _hiddenEdges (hidden) {
		const positions = [];
		hidden.forEach ((h, i) => h && positions.push (i));
		return positions.length ? positions : null;
	}
	
	// This model's visible faces in its own tree's back-to-front order, given in
	// another model's space, ready to be drawn inside that model's tree (see
	// BSPTree.ordered). A model drawn this way gets a tree even if `bsp` is off.
	_piecesIn (host, camera) {
		this._bspTree ??= new BSPTree (this.vertices, this._bspPolygons ());
		const tree = this._bspTree;
		const m = this.localMatrix();
		const inverse = host.localMatrix();
		inverse.invert();
		m.multiplyMatrix (inverse);
		const e = m.elements;
		const toHost = ([x, y, z]) => {
			const w = e[3] * x + e[7] * y + e[11] * z + e[15];
			return [
				(e[0] * x + e[4] * y + e[8] * z + e[12]) / w,
				(e[1] * x + e[5] * y + e[9] * z + e[13]) / w,
				(e[2] * x + e[6] * y + e[10] * z + e[14]) / w,
			];
		};
		let viewMatrix = null;
		const view = () => (viewMatrix ??= this._viewMatrix (camera));
		const pieces = [];
		for (const p of tree.ordered (this._eyeInModelSpace (camera))) {
			const style = {
				fill: p.plain ? this.fill : this._faceColor (p.face, 'fill'),
				stroke: p.plain ? this.stroke : this._faceColor (p.face, 'stroke'),
			};
			if (p.billboard) {
				// Can't be cut (it turns to face the camera): placed by its centre.
				const polygon = this._faceFromRecord (p, null, camera, view);
				if (polygon) {
					const center = [0, 0, 0];
					for (const i of p.ring) {
						for (let k = 0; k < 3; k++) center[k] += tree.vertices[i][k] / p.ring.length;
					}
					pieces.push ({ center: toHost (center), polygon });
				}
			} else {
				pieces.push ({ points: p.ring.map (i => toHost (tree.vertices[i])), hidden: p.hidden, ...style });
			}
		}
		return { center: toHost (this._center()), pieces };
	}
	
	// `objects`: other models to draw among this model's faces, from _piecesIn.
	_bspTransformedPolygons (camera, objects = []) {
		this._bspTree ??= new BSPTree (this.vertices, this._bspPolygons ());
		const tree = this._bspTree;
		const ordered = tree.ordered (this._eyeInModelSpace (camera), objects);
		
		// Project the tree's vertices and the other models' (cut) faces' points together.
		const points = tree.vertices.slice ();
		for (const p of ordered) {
			if (p.piece?.points) {
				p.offset = points.length;
				points.push (...p.piece.points.map (([x, y, z]) => [x, y, z, 1]));
			}
		}
		const projected = camera.projectPoints (this.localMatrix(), points);
		let viewMatrix = null;
		const view = () => (viewMatrix ??= this._viewMatrix (camera));
		
		const polygons = [];
		for (const p of ordered) {
			if (!p.piece) {
				const polygon = this._faceFromRecord (p, projected, camera, view);
				if (polygon) polygons.push (polygon);
			} else if (p.piece.polygon) {
				polygons.push (p.piece.polygon);
			} else {
				const piece = p.piece;
				const vertices = projected.slice (p.offset, p.offset + piece.points.length);
				if (!vertices.every (vertex => vertex[3])) {
					continue;
				}
				const polygon = new Face();
				polygon.vertices = [...vertices, vertices[0]];
				polygon.hiddenEdges = Model3D._hiddenEdges (piece.hidden);
				polygon.doublesided = true;
				polygon.fill = piece.fill;
				polygon.stroke = piece.stroke;
				polygon.computeAverageDepth ();
				polygons.push (polygon);
			}
		}
		return polygons;
	}
	
	// The average of the model's vertices, in its own space.
	_center () {
		const center = [0, 0, 0];
		for (const v of this.vertices) {
			center[0] += v[0] / this.vertices.length;
			center[1] += v[1] / this.vertices.length;
			center[2] += v[2] / this.vertices.length;
		}
		return center;
	}
	
	// Depth of the model's centre, on the same scale as Face.depth. Used to order
	// whole models against each other.
	centerDepth (camera) {
		return camera.projectPoints (this.localMatrix(), [[...this._center(), 1]])[0][2];
	}
	
	// All the models' polygons in back-to-front drawing order.
	//
	// A model attached (through `parent`, at any depth) to a BSP model in the list
	// is drawn inside that model's tree: its faces are sent down the tree and cut on
	// its planes like the tree's own, so they sort exactly against each of its
	// faces -- even where the attached model is partly sunk into it, like the
	// treads mounted into the crawler's body. Attached models get a tree of their
	// own for their internal order, whether or not their `bsp` is set.
	//
	// What's left is ordered as before: a BSP model's faces stay together, in its
	// tree's order, placed by the model's centre depth; other models' faces are
	// depth-sorted individually. (Ordering separate models by their centres is
	// only reliable for models that are well apart.)
	static orderedPolygons (models, camera) {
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
		// A BSP model's polygons in order, with the models attached to it drawn among them.
		const polygonsOf = model => {
			const objects = (guests.get (model) ?? [])
				.filter (guest => guest.vertices.length)
				.map (guest => guest._piecesIn (model, camera));
			return model._bspTransformedPolygons (camera, objects);
		};
		
		const items = [];
		for (const model of models) {
			if (hostOf (model)) {
				continue;	// drawn with its host
			}
			if (model.bsp) {
				const polygons = polygonsOf (model);
				if (polygons.length) {
					items.push ({ depth: model.centerDepth (camera), polygons });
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

	transformedPolygons (camera) {
		if (this.bsp) {
			return this._bspTransformedPolygons (camera);
		}

		// Project vertices.
		const projectedVertices = camera.projectPoints (this.localMatrix(), this.vertices);
		
		// Create polygons with new vertices.
		const transformedPolygons = [];
		let viewMatrix = null;	// model-to-view-space, built only if a billboard face needs it
		for (let f = 0; f < this.faces.length; f++) {
			const newPolygon = new Face();
			let oneFace = this.faces[f];
			const length = oneFace.length;
			newPolygon.valid = this._allVerticesValid(oneFace, projectedVertices);
			if (newPolygon.valid) {
				for (let v = 0; v < length; v++) {
					newPolygon.vertices.push (projectedVertices[oneFace[v]]);
				}
				newPolygon.computeAverageDepth();
			}
			newPolygon.fill = this.fill;
			newPolygon.stroke = this.stroke;
			transformedPolygons.push (newPolygon);
		}
		for (let f = 0; f < this.faces2.length; f++) {
			const newPolygon = new Face();
			let oneFace = this.faces2[f];
			const vertices = oneFace.vertices;
			const length = vertices.length;
			if (oneFace.billboard) {
				viewMatrix ??= this._viewMatrix(camera);
				newPolygon.vertices = this._billboardVertices(vertices, viewMatrix, camera);
				newPolygon.valid = newPolygon.vertices.every(vertex => vertex[3]);
				newPolygon.doublesided = true;	// it always faces the camera anyway
			} else {
				newPolygon.valid = this._allVerticesValid(vertices, projectedVertices);
				if (newPolygon.valid) {
					for (let v = 0; v < length; v++) {
						newPolygon.vertices.push (projectedVertices[vertices[v]]);
					}
				}
			}
			if (newPolygon.valid) {
				newPolygon.computeAverageDepth();
			}
			newPolygon.fill = this._faceColor(oneFace, 'fill');
			newPolygon.stroke = this._faceColor(oneFace, 'stroke');
			if (oneFace.doublesided) {
				newPolygon.doublesided = oneFace.doublesided;
			}
			if (oneFace.hiddenEdges) {
				newPolygon.hiddenEdges = oneFace.hiddenEdges;
			}
			transformedPolygons.push (newPolygon);
		}
		
		if (this.subfaces) {
			for (let s = 0; s < this.subfaces.length; s++) {
				const oneSubface = this.subfaces[s];
				const vertices = oneSubface.vertices;
				const parentIndex = oneSubface.parent;
				const parentPolygon = transformedPolygons[parentIndex];
				const subfaceValid = this._allVerticesValid(vertices, projectedVertices);
				// Only draw a subface if both it and the face it decorates survived projection.
				if (subfaceValid && parentPolygon && parentPolygon.valid) {
					const newPolygon = new Face();
					const length = vertices.length;
					for (let v = 0; v < length; v++) {
						newPolygon.vertices.push (projectedVertices[vertices[v]]);
					}
					newPolygon.fill = this._faceColor(oneSubface, 'fill');
					newPolygon.stroke = this._faceColor(oneSubface, 'stroke');
					if (oneSubface.hiddenEdges) {
						newPolygon.hiddenEdges = oneSubface.hiddenEdges;
					}
					parentPolygon.subfaces.push(newPolygon);
				}
			}
		}
		
		// Drop any face that couldn't be safely projected. Subfaces attached above
		// were already gated on their parent's validity, so nothing is left dangling.
		return transformedPolygons.filter(polygon => polygon.valid);
	}
}
