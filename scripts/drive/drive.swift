// Driving time between two addresses for a given departure time, from the Mac's own maps (CC17 spec
// section 2). No key and no account. One question a run: a line of JSON in, a line of JSON out.
//
//   in   {"from": "address", "to": "address", "depart": 1767000000}      depart: seconds since 1970
//   out  {"ok": true, "minutes": 35, "miles": 21, "depart": 1767000000}
//        {"ok": false, "why": "bad_address" | "no_route" | "limited" | "slow" | "failed", "which": "from" | "to"}
//
// It prints nothing else and writes nothing to disk.
import CoreLocation
import Foundation
import MapKit

struct Ask: Decodable {
  let from: String
  let to: String
  let depart: Double
}

func answer(_ fields: [String: Any]) -> Never {
  let data = (try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])) ?? Data()
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
  exit(0)
}
func refuse(_ why: String, _ which: String = "") -> Never {
  answer(which.isEmpty ? ["ok": false, "why": why] : ["ok": false, "why": why, "which": which])
}

func reason(_ error: Error) -> String {
  let e = error as NSError
  if e.domain == MKErrorDomain {
    switch MKError.Code(rawValue: UInt(e.code)) {
    case .loadingThrottled: return "limited"
    case .directionsNotFound: return "no_route"
    case .placemarkNotFound: return "bad_address"
    default: return "failed"
    }
  }
  if e.domain == kCLErrorDomain {
    switch CLError.Code(rawValue: e.code) {
    case .network: return "limited"
    case .geocodeFoundNoResult, .geocodeFoundPartialResult: return "bad_address"
    default: return "failed"
    }
  }
  return "failed"
}

func words(_ s: String) -> [String] {
  s.lowercased().folding(options: .diacriticInsensitive, locale: nil).components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }
}

// The place the address means, or nothing: Maps answers something for almost any words, and a drive time to
// the wrong town looks as good as a right one. So the house number and the zip code must be in what Maps
// found, and at least half of the other words. A place with a name instead of a number ("City Hall, Sample
// Town") is looked up only when a town is written after a comma, and every word of it must be there.
func means(_ item: MKMapItem, _ address: String, all: Bool) -> Bool {
  let asked = words(address)
  let got = Set(words([item.name ?? "", item.address?.fullAddress ?? "", item.addressRepresentations?.fullAddress(includingRegion: true, singleLine: true) ?? ""].joined(separator: " ")))
  let numbers = asked.filter { Int($0) != nil }
  let names = asked.filter { Int($0) == nil && $0.count > 2 }
  let found = names.filter(got.contains).count
  return numbers.allSatisfy(got.contains) && (all ? found == names.count : found * 2 >= names.count)
}

@MainActor
func place(_ address: String, _ which: String) async -> MKMapItem {
  do {
    if words(address).contains(where: { Int($0) != nil }) {
      let items = try await MKGeocodingRequest(addressString: address)?.mapItems ?? []
      if let item = items.first(where: { means($0, address, all: false) }) { return item }
    } else if address.contains(",") {
      let request = MKLocalSearch.Request()
      request.naturalLanguageQuery = address
      if let item = try await MKLocalSearch(request: request).start().mapItems.first(where: { means($0, address, all: true) }) { return item }
    }
    refuse("bad_address", which)
  } catch {
    refuse(reason(error), which)
  }
}

@MainActor
func run() async {
  let input = FileHandle.standardInput.readDataToEndOfFile()
  guard let ask = try? JSONDecoder().decode(Ask.self, from: input), !ask.from.isEmpty, !ask.to.isEmpty else { refuse("failed") }
  let request = MKDirections.Request()
  request.source = await place(ask.from, "from")
  request.destination = await place(ask.to, "to")
  request.transportType = .automobile
  request.departureDate = Date(timeIntervalSince1970: ask.depart)
  do {
    let eta = try await MKDirections(request: request).calculateETA()
    answer([
      "ok": true, "minutes": max(1, Int((eta.expectedTravelTime / 60).rounded(.up))), "miles": Int((eta.distance / 1609.344).rounded()),
      "depart": Int(eta.expectedDepartureDate.timeIntervalSince1970),
    ])
  } catch {
    refuse(reason(error))
  }
}

Task { @MainActor in await run() }
DispatchQueue.main.asyncAfter(deadline: .now() + 25) { refuse("slow") }
RunLoop.main.run()
