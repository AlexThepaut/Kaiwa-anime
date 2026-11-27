// Logo de Kaiwa Anime : le sceau « 会 » de Kaiwa (vermillon, Shippori Mincho) avec une pastille de lecture.
// Usage (depuis la racine du projet) : swift scripts/logo.swift
//   puis : npx tauri icon assets/logo.png
import AppKit
import CoreText

let police = "node_modules/@fontsource/shippori-mincho/files/shippori-mincho-117-700-normal.woff2"
guard let descripteurs = CTFontManagerCreateFontDescriptorsFromURL(URL(fileURLWithPath: police) as CFURL) as? [CTFontDescriptor],
      let descripteur = descripteurs.first else { fatalError("Police illisible : \(police)") }
let font = CTFontCreateWithFontDescriptor(descripteur, 450, nil)
var caractere: [UniChar] = Array("会".utf16)
var glyphe: [CGGlyph] = [0]
guard CTFontGetGlyphsForCharacters(font, &caractere, &glyphe, 1), let trace = CTFontCreatePathForGlyph(font, glyphe[0], nil) else {
    fatalError("Glyphe 会 absent")
}

// Repère de dessin : 1024 x 1024, origine en bas à gauche.
let vermillon = (hex: "#C8452D", rgb: (200.0, 69.0, 45.0))
let creme = (hex: "#FBF3E4", rgb: (251.0, 243.0, 228.0))
let sceau = CGRect(x: 76, y: 76, width: 872, height: 872)
let boite = trace.boundingBoxOfPath
var centrage = CGAffineTransform(translationX: 494 - boite.midX, y: 534 - boite.midY)
let kanji = trace.copy(using: &centrage)!
let anneau = CGRect(x: 656, y: 52, width: 316, height: 316)   // liseré crème qui détache la pastille
let pastille = anneau.insetBy(dx: 24, dy: 24)
let triangle = CGMutablePath()
let c = CGPoint(x: pastille.midX, y: pastille.midY)
triangle.move(to: CGPoint(x: c.x - 44, y: c.y + 70))
triangle.addLine(to: CGPoint(x: c.x + 78, y: c.y))
triangle.addLine(to: CGPoint(x: c.x - 44, y: c.y - 70))
triangle.closeSubpath()
let vert = (hex: "#3F6B4A", rgb: (63.0, 107.0, 74.0))

func couleur(_ t: (hex: String, rgb: (Double, Double, Double))) -> CGColor {
    CGColor(srgbRed: t.rgb.0 / 255, green: t.rgb.1 / 255, blue: t.rgb.2 / 255, alpha: 1)
}
let formes: [(CGPath, (hex: String, rgb: (Double, Double, Double)))] = [
    (CGPath(ellipseIn: sceau, transform: nil), vermillon),
    (kanji, creme),
    (CGPath(ellipseIn: anneau, transform: nil), creme),
    (CGPath(ellipseIn: pastille, transform: nil), vert),
    (triangle, creme),
]

let ctx = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
for (forme, teinte) in formes {
    ctx.addPath(forme)
    ctx.setFillColor(couleur(teinte))
    ctx.fillPath()
}
let png = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
try! png.write(to: URL(fileURLWithPath: "assets/logo.png"))

// Même dessin en SVG (axe vertical retourné).
func chemin(_ p: CGPath) -> String {
    var d = ""
    func pt(_ q: CGPoint) -> String { String(format: "%.1f %.1f", q.x, 1024 - q.y) }
    p.applyWithBlock { e in
        let q = e.pointee.points
        switch e.pointee.type {
        case .moveToPoint: d += "M\(pt(q[0]))"
        case .addLineToPoint: d += "L\(pt(q[0]))"
        case .addQuadCurveToPoint: d += "Q\(pt(q[0])) \(pt(q[1]))"
        case .addCurveToPoint: d += "C\(pt(q[0])) \(pt(q[1])) \(pt(q[2]))"
        case .closeSubpath: d += "Z"
        @unknown default: break
        }
    }
    return d
}
let corps = formes.map { "  <path fill=\"\($0.1.hex)\" d=\"\(chemin($0.0))\"/>" }.joined(separator: "\n")
let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1024 1024\">\n\(corps)\n</svg>\n"
try! svg.write(toFile: "assets/logo.svg", atomically: true, encoding: .utf8)
print("assets/logo.png et assets/logo.svg écrits")
