// bsp.js
//
// A binary space partitioning tree over one model's faces, in model space. Built
// once when the model loads; each frame, walking it gives a back-to-front drawing
// order that is exact from any viewpoint -- no per-frame depth sort, and none of
// the "large face and small face swap order as the model turns" artifacts that
// sorting by average depth produces.
//
// Building: pick a face, and use its plane to divide the remaining faces into
// those in front of it and those behind it (cutting any face that straddles the
// plane in two), then do the same to each group. Drawing: at each node, draw the
// side of the plane the camera is NOT on, then the node's own faces, then the
// side the camera IS on.
//
// Faces are given as polygon records (see Model3D._bspPolygons):
//   ring      unique vertex indices, in order (not closed: no repeated first vertex)
//   hidden    per edge, true if the edge is not stroked (edge i: ring[i] -> ring[i + 1])
//   planeId   faces sharing a planeId lie in one plane; a subface takes its parent's
//   subface   true for a subface: never chosen as a splitter, and drawn after the
//             other faces in its plane, so it always lands on top of its parent
//   billboard true for a billboard face: placed in the tree by its centre only
//   face      the face's JSON entry (fill, stroke, doublesided, ...), passed through
//
// Cutting a face adds vertices, so the tree keeps its own copy of the vertex list:
// the model's vertices first (same indices), then the new ones.
//
// Other models can be drawn inside the tree's order too (see ordered()): their
// faces are sent down the tree each frame and cut on its planes just like the
// tree's own, so a model that is partly sunk into this one -- a tread mounted
// into the crawler's body -- still sorts exactly against each of its faces.

export class BSPTree {
	// Points closer than this to a splitting plane count as on it. Relative to the
	// model's size, so hand-built faces that are only nearly flat don't get cut
	// into slivers by their own neighbours.
	static EPSILON_SCALE = 1e-3;

	constructor (vertices, polygons) {
		this.vertices = vertices.map (v => [v[0], v[1], v[2], 1]);
		this.planes = new Map ();	// planeId -> { n: [x, y, z], d }
		this.epsilon = BSPTree.EPSILON_SCALE * this._extent ();

		// Faces that aren't flat, as { planeId, offset }: no single depth is right
		// for such a face, so the order may be wrong around it.
		this.warped = [];
		for (const polygon of polygons) {
			if (!polygon.billboard && !this.planes.has (polygon.planeId)) {
				this.planes.set (polygon.planeId, BSPTree.planeOf (polygon.ring.map (i => this.vertices[i])));
			}
			if (!polygon.billboard && !polygon.subface) {
				const plane = this.planes.get (polygon.planeId);
				const offset = Math.max (...polygon.ring.map (i => Math.abs (BSPTree.side (plane, this.vertices[i]))));
				if (offset > this.epsilon) {
					this.warped.push ({ planeId: polygon.planeId, offset });
				}
			}
		}
		this.root = this._build (polygons);
	}

	// Returns the polygon records in back-to-front order for an eye at `eye`
	// (model space), leaving out faces that face away from it.
	//
	// `objects` are other models to draw among this model's faces, each
	//   { center, pieces }, everything in this model's space:
	//   center   the object's centre: orders objects that end up in the same region
	//   pieces   its visible faces, already in back-to-front order among themselves:
	//            { points, hidden, ... } (cut on the tree's planes as needed), or
	//            { center, ... } for one that can't be cut (a billboard), placed by
	//            its centre alone
	// Pieces come back in their places in the order as { piece }; a cut one has its
	// own `points` and `hidden`, and the rest of its fields copied.
	ordered (eye, objects = []) {
		const out = [];
		this._walk (this.root, eye, out, objects);
		return out;
	}

	// Signed distance of a point from a plane: positive on the side the face's
	// outward normal points to.
	static side (plane, p) {
		return plane.n[0] * p[0] + plane.n[1] * p[1] + plane.n[2] * p[2] + plane.d;
	}

	_extent () {
		let max = 0;
		for (const v of this.vertices) {
			max = Math.max (max, Math.abs (v[0]), Math.abs (v[1]), Math.abs (v[2]));
		}
		return max || 1;
	}

	// Best-fit plane (Newell's method) of a polygon's points, so a quad that isn't
	// quite flat still gets a sensible one. Faces are wound clockwise seen from
	// outside, so this normal, negated, points outward.
	static planeOf (points) {
		const n = [0, 0, 0];
		const c = [0, 0, 0];
		for (let i = 0; i < points.length; i++) {
			const a = points[i];
			const b = points[(i + 1) % points.length];
			n[0] += (a[1] - b[1]) * (a[2] + b[2]);
			n[1] += (a[2] - b[2]) * (a[0] + b[0]);
			n[2] += (a[0] - b[0]) * (a[1] + b[1]);
			c[0] += a[0] / points.length;
			c[1] += a[1] / points.length;
			c[2] += a[2] / points.length;
		}
		const length = Math.hypot (n[0], n[1], n[2]) || 1;
		const outward = [-n[0] / length, -n[1] / length, -n[2] / length];
		return { n: outward, d: -(outward[0] * c[0] + outward[1] * c[1] + outward[2] * c[2]) };
	}

	_center (ring) {
		const c = [0, 0, 0];
		for (const i of ring) {
			c[0] += this.vertices[i][0] / ring.length;
			c[1] += this.vertices[i][1] / ring.length;
			c[2] += this.vertices[i][2] / ring.length;
		}
		return c;
	}

	// -1 behind, 0 on, 1 in front of the plane.
	_classify (plane, p) {
		const s = BSPTree.side (plane, p);
		return s > this.epsilon ? 1 : (s < -this.epsilon ? -1 : 0);
	}

	// Where `polygon` falls relative to the splitter: 'on', 'front', 'back' or 'split'.
	_place (polygon, splitter, plane) {
		if (polygon.planeId === splitter.planeId && !polygon.billboard) {
			return 'on';
		}
		if (polygon.billboard) {
			const c = this._classify (plane, this._center (polygon.ring));
			return c > 0 ? 'front' : (c < 0 ? 'back' : 'on');
		}
		let front = false;
		let back = false;
		for (const i of polygon.ring) {
			const c = this._classify (plane, this.vertices[i]);
			front ||= c > 0;
			back ||= c < 0;
		}
		if (front && back) {
			return 'split';
		}
		return front ? 'front' : (back ? 'back' : 'on');
	}

	// The splitter that cuts the fewest faces, breaking ties toward an even split.
	// Subfaces and billboards are never splitters (unless nothing else is left).
	_chooseSplitter (polygons) {
		const candidates = polygons.filter (p => !p.subface && !p.billboard);
		if (candidates.length === 0) {
			return polygons.find (p => !p.billboard) ?? null;
		}
		let best = null;
		let bestScore = Infinity;
		for (const candidate of candidates) {
			const plane = this.planes.get (candidate.planeId);
			let splits = 0;
			let front = 0;
			let back = 0;
			for (const p of polygons) {
				const where = this._place (p, candidate, plane);
				if (where === 'split') splits++;
				else if (where === 'front') front++;
				else if (where === 'back') back++;
			}
			const score = splits * 8 + Math.abs (front - back);
			if (score < bestScore) {
				bestScore = score;
				best = candidate;
			}
		}
		return best;
	}

	_build (polygons) {
		if (polygons.length === 0) {
			return null;
		}
		const splitter = this._chooseSplitter (polygons);
		if (!splitter) {
			// Only billboards left: no plane to split on, so keep them in a leaf.
			return { plane: null, on: polygons, front: null, back: null };
		}
		const plane = this.planes.get (splitter.planeId);
		const on = [];
		const front = [];
		const back = [];
		for (const p of polygons) {
			const where = this._place (p, splitter, plane);
			if (where === 'on') on.push (p);
			else if (where === 'front') front.push (p);
			else if (where === 'back') back.push (p);
			else {
				const [f, b] = this._split (p, plane);
				if (f) front.push (f);
				if (b) back.push (b);
			}
		}
		// Within the plane: faces first, then their subfaces on top, then billboards.
		const rank = p => (p.billboard ? 2 : (p.subface ? 1 : 0));
		on.sort ((a, b) => rank (a) - rank (b));
		return { plane, on, front: this._build (front), back: this._build (back) };
	}

	// Cuts a polygon in two along the plane. Each piece keeps its original edges'
	// hidden flags; the new edge along the cut is hidden, since it runs through the
	// middle of what is drawn as one face.
	_split (polygon, plane) {
		const [front, back] = this._splitRing (polygon.ring, polygon.hidden, plane,
			i => this.vertices[i],
			(a, b, t) => {
				this.vertices.push (BSPTree._lerp (this.vertices[a], this.vertices[b], t));
				return this.vertices.length - 1;
			});
		return [front, back].map (piece => piece && { ...polygon, ring: piece.ring, hidden: piece.hidden });
	}
	
	static _lerp (a, b, t) {
		return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2]), 1];
	}
	
	// Cuts a ring -- of vertex indices or of points; `position` gives an entry's
	// point and `between` makes the entry where an edge crosses the plane -- into
	// its front and back pieces, { ring, hidden } or null when a side gets nothing.
	_splitRing (ring, hidden, plane, position, between) {
		const pieces = [
			{ ring: [], hidden: [], side: 1 },
			{ ring: [], hidden: [], side: -1 },
		];
		for (let i = 0; i < ring.length; i++) {
			const ia = ring[i];
			const ib = ring[(i + 1) % ring.length];
			const a = position (ia);
			const b = position (ib);
			const ca = this._classify (plane, a);
			const cb = this._classify (plane, b);
			for (const piece of pieces) {
				if (ca === piece.side || ca === 0) {
					piece.ring.push (ia);
					// From a vertex on this piece's side, the next edge is (part of)
					// the original one -- all of it, or up to where it crosses the
					// cut. From a vertex on the cut, it's the original edge only if
					// that heads into this piece; otherwise it runs along the cut.
					const alongOriginal = ca === piece.side || cb === piece.side || cb === 0;
					piece.hidden.push (alongOriginal ? hidden[i] : true);
				}
			}
			if (ca * cb < 0) {
				const da = BSPTree.side (plane, a);
				const db = BSPTree.side (plane, b);
				const crossing = between (ia, ib, da / (da - db));
				for (const piece of pieces) {
					piece.ring.push (crossing);
					// From the cut point, the piece on b's side carries on along the
					// original edge; the other piece turns along the cut.
					piece.hidden.push (cb === piece.side ? hidden[i] : true);
				}
			}
		}
		return pieces.map (piece => (piece.ring.length >= 3) ? { ring: piece.ring, hidden: piece.hidden } : null);
	}
	
	// Divides an object's pieces between the two sides of a plane, cutting those
	// that straddle it. A piece lying in the plane goes with the eye's side, so it
	// is drawn after the tree's faces in that plane, like a subface.
	_divide (pieces, plane, eyeInFront) {
		const front = [];
		const back = [];
		for (const piece of pieces) {
			if (!piece.points) {
				const c = this._classify (plane, piece.center);
				((c > 0 || (c === 0 && eyeInFront)) ? front : back).push (piece);
				continue;
			}
			let inFront = false;
			let behind = false;
			for (const p of piece.points) {
				const c = this._classify (plane, p);
				inFront ||= c > 0;
				behind ||= c < 0;
			}
			if (inFront && behind) {
				const [f, b] = this._splitRing (piece.points, piece.hidden, plane, p => p, (a, b, t) => BSPTree._lerp (a, b, t));
				if (f) front.push ({ ...piece, points: f.ring, hidden: f.hidden });
				if (b) back.push ({ ...piece, points: b.ring, hidden: b.hidden });
			} else if (inFront || (!behind && eyeInFront)) {
				front.push (piece);
			} else {
				back.push (piece);
			}
		}
		return [front, back];
	}
	
	_walk (node, eye, out, objects) {
		if (!node || !node.plane) {
			// An empty region, or a leaf of billboards only: no plane to order by.
			// Objects that ended up together here go farthest from the eye first,
			// each one's pieces in their own order.
			const distance = o => Math.hypot (o.center[0] - eye[0], o.center[1] - eye[1], o.center[2] - eye[2]);
			objects.sort ((a, b) => distance (b) - distance (a));
			for (const object of objects) {
				for (const piece of object.pieces) {
					out.push ({ piece });
				}
			}
			if (node) {
				out.push (...node.on);
			}
			return;
		}
		const eyeInFront = BSPTree.side (node.plane, eye) > 0;
		const inFront = [];
		const behind = [];
		for (const object of objects) {
			const [front, back] = this._divide (object.pieces, node.plane, eyeInFront);
			if (front.length) inFront.push ({ center: object.center, pieces: front });
			if (back.length) behind.push ({ center: object.center, pieces: back });
		}
		this._walk (eyeInFront ? node.back : node.front, eye, out, eyeInFront ? behind : inFront);
		for (const p of node.on) {
			if (p.billboard || p.face.doublesided || BSPTree.side (this.planes.get (p.planeId), eye) > 0) {
				out.push (p);
			}
		}
		this._walk (eyeInFront ? node.front : node.back, eye, out, eyeInFront ? inFront : behind);
	}
}
