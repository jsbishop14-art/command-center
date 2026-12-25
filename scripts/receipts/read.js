// Reads a receipt or statement on this Mac with macOS's own frameworks (CC16): PDFKit for a PDF, Vision
// for a photo. Nothing leaves the Mac and nothing is installed. The file comes in on standard input and
// the answer goes out as JSON, so nothing is written to disk.
//   osascript -l JavaScript scripts/receipts/read.js text     {ok, kind: "pdf" | "image", pages, text}
//   osascript -l JavaScript scripts/receipts/read.js jpeg N   {ok, data}  a photo as a JPEG under N bytes
ObjC.import("Foundation");
ObjC.import("AppKit");
ObjC.import("PDFKit");
ObjC.import("Vision");

// The words in a picture, put back into lines from left to right.
function words(data) {
  const req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = 0;
  req.usesLanguageCorrection = false;
  const handler = $.VNImageRequestHandler.alloc.initWithDataOptions(data, $({}));
  if (!handler.performRequestsError($([req]), Ref())) return null;
  const parts = [];
  for (let i = 0; i < req.results.count; i++) {
    const best = req.results.objectAtIndex(i).topCandidates(1);
    if (!best.count) continue;
    const b = req.results.objectAtIndex(i).boundingBox;
    parts.push({ text: ObjC.unwrap(best.objectAtIndex(0).string), x: b.origin.x, y: b.origin.y + b.size.height / 2, h: b.size.height });
  }
  parts.sort((a, b) => b.y - a.y);
  const rows = [];
  for (const p of parts) {
    const row = rows.find((r) => Math.abs(r.y - p.y) < Math.min(r.h, p.h) * 0.6);
    if (row) row.parts.push(p);
    else rows.push({ y: p.y, h: p.h, parts: [p] });
  }
  return rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.text).join("  ")).join("\n");
}

// A picture drawn on white, at most `max` points on its longer side, as JPEG.
function jpeg(image, max, quality) {
  const s = image.size;
  const k = Math.min(1, max / Math.max(s.width, s.height));
  const size = $.NSMakeSize(Math.max(1, Math.round(s.width * k)), Math.max(1, Math.round(s.height * k)));
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, size.width, size.height, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  $.NSColor.whiteColor.set;
  $.NSRectFill($.NSMakeRect(0, 0, size.width, size.height));
  image.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, size.width, size.height), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1);
  $.NSGraphicsContext.restoreGraphicsState;
  return rep.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $({ NSImageCompressionFactor: quality }));
}

// The picture as its pixels are, not as its print size says.
function picture(data) {
  const image = $.NSImage.alloc.initWithData(data);
  if (!image || image.isNil() || !image.representations.count) return null;
  const rep = image.representations.objectAtIndex(0);
  if (rep.pixelsWide > 0 && rep.pixelsHigh > 0) image.size = $.NSMakeSize(rep.pixelsWide, rep.pixelsHigh);
  return image;
}

function run(argv) {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  if (argv[0] === "jpeg") {
    const image = picture(data);
    if (!image) return JSON.stringify({ ok: false });
    for (const [max, quality] of [[2400, 0.8], [1800, 0.7], [1400, 0.6], [1000, 0.5]]) {
      const out = jpeg(image, max, quality);
      if (out.length <= Number(argv[1])) return JSON.stringify({ ok: true, data: ObjC.unwrap(out.base64EncodedStringWithOptions(0)) });
    }
    return JSON.stringify({ ok: false });
  }
  const doc = $.PDFDocument.alloc.initWithData(data);
  if (doc && !doc.isNil()) {
    const pages = Number(doc.pageCount);
    let text = ObjC.unwrap(doc.string) || "";
    // A scan has pictures and no words.
    if (text.replace(/\s/g, "").length < 20) {
      text = "";
      for (let i = 0; i < Math.min(pages, 5); i++) {
        const box = doc.pageAtIndex(i).boundsForBox(0).size;
        const k = 2200 / Math.max(box.width, box.height);
        const image = doc.pageAtIndex(i).thumbnailOfSizeForBox($.NSMakeSize(box.width * k, box.height * k), 0);
        text += (words(jpeg(image, 2200, 0.9)) || "") + "\n";
      }
    }
    return JSON.stringify({ ok: true, kind: "pdf", pages, text });
  }
  const image = picture(data);
  const text = image && words(jpeg(image, 3000, 0.9));
  return JSON.stringify(text === null || !image ? { ok: false } : { ok: true, kind: "image", pages: 1, text });
}
