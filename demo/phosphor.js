// phosphor.js

import { Matrix4 } from '../matrix4.js';
import { Camera } from '../camera.js';
import { Face } from '../face.js';
import { Model3D } from '../model3d.js';
import { FPS } from '../fps.js';

export class Phosphor {
	// Background colors: sky fades from SKY_TOP down to SKY_HORIZON.
	static SKY_TOP = 'black';
	static SKY_HORIZON = 'rgb(255, 165, 0)';	// the phosphor orange used on the models
	static GROUND = 'black';

	constructor () {
		this.canvas = null;
		this.ctx = null;
		this.cameraMatrix = new Matrix4();
		this.camera = new Camera();
		// Created up front (not null) so that if the tread.json fetch resolves
		// before the crawler.json fetch does, `tread.parent = this.crawler` still
		// points at a real, stable object -- see initCrawler()/initTread() below.
		this.crawler = new Model3D();
		this.treads = [];
		this.rotXVel = (Math.PI / 500);
		this.rotYVel = (Math.PI / 500);
		this.rotZVel = (Math.PI / 500);
		this.fps = new FPS ();
		
		this.velocity = 0;
		this.targetVelocity = 0;
		this.rotationalVelocity = 0;
		this.userControlling = false;
		this.upKeyDown = false;
		this.downKeyDown = false;
		this.fovDecreaseKeyDown = false;
		this.fovIncreaseKeyDown = false;
	}
	
	_primaryAction (down) {
	}

	_secondaryAction (down) {
	}
	
	_upAction (down) {
		if (down) {
			if (this.upKeyDown) {
				return;
			}
			this.upKeyDown = true;
			if (this.targetVelocity < 0) {
				this.targetVelocity = 0;
			} else {
				this.targetVelocity = 0.2;
			}
			this.userControlling = true;
		} else {
			this.upKeyDown = false;
		}
	}
	
	_downAction (down) {
		if (down) {
			if (this.downKeyDown) {
				return;
			}
			this.downKeyDown = true;
			if (this.targetVelocity > 0) {
				this.targetVelocity = 0;
			} else {
				this.targetVelocity = -0.2;
			}
			this.velocity = 0;
			this.userControlling = true;
		} else {
			this.downKeyDown = false;
		}
	}
	
	_leftAction (down) {
		if (down) {
			this.rotationalVelocity = (Math.PI / -500);			
		} else {
			this.rotationalVelocity = 0;
		}
		this.userControlling = true;
	}
	
	_rightAction (down) {
		if (down) {
			this.rotationalVelocity = (Math.PI / 500);
		} else {
			this.rotationalVelocity = 0;
		}
		this.userControlling = true;
	}
	
	_fovAction (direction, down) {
		if (direction < 0) {
			this.fovDecreaseKeyDown = down;
		} else {
			this.fovIncreaseKeyDown = down;
		}
	}
	
	_initKeyListeners () {
		document.addEventListener ("keydown", (e) =>{
			if ((e.code == "Space") || (e.code == "Enter")) {
				e.preventDefault ();
				this._primaryAction (true);
			} else if (e.code == "KeyZ") {
				this._secondaryAction (true);
			} else if ((e.code == "ArrowUp") || (e.code == "KeyW")) {
				e.preventDefault ();
				this._upAction (true);
			} else if ((e.code == "ArrowDown") || (e.code == "KeyS")) {
				e.preventDefault ();
				this._downAction (true);
			} else if ((e.code == "ArrowLeft") || (e.code == "KeyA")) {
				this._leftAction (true);
			} else if ((e.code == "ArrowRight") || (e.code == "KeyD")) {
				this._rightAction (true);
			} else if (e.code == "BracketLeft") {
				this._fovAction (-1, true);
			} else if (e.code == "BracketRight") {
				this._fovAction (1, true);
			}
		});
		
		document.addEventListener ("keyup", (e) =>{
			if ((e.code == "Space") || (e.code == "Enter")) {
				this._primaryAction (false);
			} else if (e.code == "KeyZ") {
				this._secondaryAction (false);
			} else if ((e.code == "ArrowUp") || (e.code == "KeyW")) {
				this._upAction (false);
			} else if ((e.code == "ArrowDown") || (e.code == "KeyS")) {
				this._downAction (false);
			} else if ((e.code == "ArrowLeft") || (e.code == "KeyA")) {
				this._leftAction (false);
			} else if ((e.code == "ArrowRight") || (e.code == "KeyD")) {
				this._rightAction (false);
			} else if (e.code == "BracketLeft") {
				this._fovAction (-1, false);
			} else if (e.code == "BracketRight") {
				this._fovAction (1, false);
			}
		});
	}
	
	initCrawler (jsonData) {
		// NOTE: intentionally populating the existing this.crawler object (created in the
		// constructor) rather than doing `this.crawler = new Model3D()` here. crawler.json
		// and tread.json load via independent, unordered fetches (see init() below); if this
		// assigned a *new* object, any tread whose fetch resolved first would have already
		// captured a reference to the *old* crawler object and would end up parented to an
		// empty, disconnected model -- rendering at the origin instead of attached to the
		// crawler, with no error, and only on the runs where that fetch happened to win the
		// race (e.g. depending on browser cache state). That's the "treads occasionally
		// don't draw" bug.
		this.crawler.initFromJSONData(jsonData);
		this.crawler.yRot = Math.PI / -2;
		this.crawler.z += 50;
	}
	
	initTread (jsonData) {
		for (let i = 0; i < 4; i++) {
			const tread = new Model3D();
			tread.initFromJSONData(jsonData);
			tread.parent = this.crawler;
			this.treads.push (tread);
			if (i === 0) {
				tread.x = -0.5;
				tread.y = -1;
			} else if (i === 1) {
				tread.x = -8.5;
				tread.y = -1;
			} else if (i === 2) {
				tread.x = -0.5;
				tread.y = -15;
			} else if (i === 3) {
				tread.x = -8.5;
				tread.y = -15;
			}
		}
	}
	
	loadPixieModel (filePath, operation) {
		fetch (filePath)
		.then (response => response.json())
		.then (data => {
			operation.call(this, data);
		})
		.catch(error => console.error(error));
	}
	
	init (canvasElement) {
		this.canvas = canvasElement;
		this.ctx = this.canvas.getContext('2d');
		
		this._initKeyListeners();
		
		this.camera.y = 15;
		
		this.loadPixieModel ('models/crawler.json', this.initCrawler);
		this.loadPixieModel ('models/tread.json', this.initTread);
	}
	
	_depthSort (polygons) {
		// Sort polygons by depth in ascending order
		polygons.sort((a, b) => a.depth - b.depth);
	}
	
	_drawPolygon (polygon) {		
		this.ctx.beginPath();
		let vertex = polygon.vertices[0];
		this.ctx.moveTo (vertex[0], vertex[1]);
		for (let v = 1; v < polygon.vertices.length; v++) {
			vertex = polygon.vertices[v];
			this.ctx.lineTo(vertex[0], vertex[1]);
		}
		
		// Fill.
		if (polygon.fill) {
			this.ctx.fillStyle = polygon.fill;
			this.ctx.fill();
		}
		
		// Stroke.
		if (polygon.stroke) {
			if (polygon.hiddenEdges) {
				// Rebuild the outline without the hidden edges (the fill above used the whole polygon).
				this.ctx.beginPath();
				const vertices = polygon.vertices;
				let penDown = false;
				for (let v = 0; v < vertices.length - 1; v++) {
					if (polygon.hiddenEdges.includes(v)) {
						penDown = false;
						continue;
					}
					if (!penDown) {
						this.ctx.moveTo (vertices[v][0], vertices[v][1]);
						penDown = true;
					}
					this.ctx.lineTo (vertices[v + 1][0], vertices[v + 1][1]);
				}
			}
			this.ctx.lineWidth = 3;
			this.ctx.strokeStyle = polygon.stroke;
			this.ctx.stroke();
		}
	}
	
	// Sky gradient above the horizon, solid ground below. The horizon sits at
	// the vertical center of the canvas because the camera never pitches or
	// rolls (camera yaw and position don't move a horizon at infinity). If the
	// camera ever pitches or rolls, the horizon must be computed instead:
	// project two horizontal directions (w = 0) through the camera's rotation
	// and perspective, and draw this background aligned to that line.
	_drawBackground () {
		const width = this.canvas.width;
		const height = this.canvas.height;
		const horizonY = height / 2.0;

		const sky = this.ctx.createLinearGradient (0, 0, 0, horizonY);
		sky.addColorStop (0, Phosphor.SKY_TOP);
		sky.addColorStop (1, Phosphor.SKY_HORIZON);
		this.ctx.fillStyle = sky;
		this.ctx.fillRect (0, 0, width, horizonY);

		this.ctx.fillStyle = Phosphor.GROUND;
		this.ctx.fillRect (0, horizonY, width, height - horizonY);
	}

	draw () {
		this._drawBackground ();
		this.ctx.lineJoin = "bevel";

		this.ctx.beginPath();
		this.ctx.moveTo (0, this.canvas.height / 2.0);
		this.ctx.lineTo (this.canvas.width, this.canvas.height / 2.0);
		this.ctx.lineWidth = 3;
		this.ctx.strokeStyle = "rgb(255, 165, 0)";
		this.ctx.stroke();

		let polygons = [];
		
		this.camera.viewPortWidth = this.ctx.canvas.width;
		this.camera.viewPortHeight = this.ctx.canvas.height;
		
		if ((this.crawler !== null) && (this.crawler !== undefined)) {
			polygons.push.apply(polygons, this.crawler.transformedPolygons (this.camera));
		}
		
		if ((this.treads !== null) && (this.treads !== undefined)) {
			for (let t = 0; t < this.treads.length; t++) {
				const oneTread = this.treads[t];
				polygons.push.apply(polygons, oneTread.transformedPolygons (this.camera));
			}
		}
		
		this._depthSort (polygons);
		
		if (polygons.length > 0) {
			for (let p = 0; p < polygons.length; p++) {
				const onePoly = polygons[p];
				if (onePoly.isBackface()) {
					continue;
				}
				this._drawPolygon (onePoly);
				
				const subfaces = onePoly.subfaces;
				if (subfaces) {
					for (let s = 0; s < subfaces.length; s++) {
						const oneSubface = subfaces[s];
						this._drawPolygon (oneSubface);
					}
				}
			}
		}
	}
	
	begin () {
		requestAnimationFrame(this.animationLoop);
	}
	
	_drawFPS (context, frameTime, fps) {
		context.font = "18px Arial";
		context.fillStyle = "#00BB00";
		context.textAlign = "right";
		context.fillText (frameTime|0 + 'ms', 126, 376);
		context.fillText (fps, 126, 396);
	}
	
	_drawFOV (context) {
		const degrees = Math.round (this.camera.fov * 180 / Math.PI);
		context.font = "18px Arial";
		context.fillStyle = "#00BB00";
		context.textAlign = "right";
		context.fillText (degrees + '° hFOV  [ / ]', 226, 416);
	}
	
	animationLoop = (currentTime) => {
		var fps = this.fps.fps ();
		var startTime = this.fps.startFrame ();
		
		if (this.fovDecreaseKeyDown) {
			this.camera.fov = Math.max (Camera.FOV_MIN, this.camera.fov - 0.01);
		}
		if (this.fovIncreaseKeyDown) {
			this.camera.fov = Math.min (Camera.FOV_MAX, this.camera.fov + 0.01);
		}
		
		if (this.crawler) {
			if (this.userControlling) {
				if (this.velocity < this.targetVelocity) {
					this.velocity += 0.001;
					if (this.velocity > this.targetVelocity) {
						this.velocity = this.targetVelocity;
					}
				} else if (this.velocity > this.targetVelocity) {
					this.velocity -= 0.001;
					if (this.velocity < this.targetVelocity) {
						this.velocity = this.targetVelocity;
					}
				}
				this.crawler.yRot += this.rotationalVelocity;
				this.crawler.x += Math.sin (this.crawler.yRot) * this.velocity;
				this.crawler.z -= Math.cos (this.crawler.yRot) * this.velocity;
			} else {
				this.crawler.yRot = this.crawler.yRot - this.rotYVel;
			}
		}
		
		this.draw ();
		
		// Display FPS.
		if (true) {
			var frameTime = this.fps.endFrame ();
			this._drawFPS (this.ctx, frameTime, fps);
		}
		this._drawFOV (this.ctx);
		
		// Kick off another animation loop.
		requestAnimationFrame (this.animationLoop);
	}
}