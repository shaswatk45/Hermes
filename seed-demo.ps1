$ErrorActionPreference = 'Stop'
$base = 'http://localhost:8090/api'

function Post($path, $obj) {
  return Invoke-RestMethod -Uri ($base + $path) -Method Post -ContentType 'application/json' -Body ($obj | ConvertTo-Json -Depth 6)
}

# Diverse, realistic shipments. 'track' = how far to advance tracking; 'lc' = issue a Letter of Credit.
$ships = @(
  @{ origin='CN Shanghai'; destination='DE Hamburg';   mode='OCEAN'; incoterm='CIF'; hsCode='8471.30'; goodsValue=420000; description='Portable laptop computers'; quantity=500; weightKg=2200; freight=8500; insurance=2100; shipper=@{name='Shenzhen Tech Exports';country='CN'}; consignee=@{name='Bavaria Imports GmbH';country='DE'}; track=4; lc=$true },
  @{ origin='IN Mumbai';   destination='US New York';   mode='AIR';   incoterm='FOB'; hsCode='3004.90'; goodsValue=185000; description='Medicaments, retail packed'; quantity=1200; weightKg=900; freight=12000; insurance=1600; shipper=@{name='Gujarat Pharma Ltd';country='IN'}; consignee=@{name='Atlantic Health Dist';country='US'}; track=3; lc=$false },
  @{ origin='VN Haiphong'; destination='NL Rotterdam';  mode='OCEAN'; incoterm='CFR'; hsCode='6109.10'; goodsValue=95000;  description='Cotton knitted T-shirts'; quantity=40000; weightKg=4800; freight=6200; insurance=700; shipper=@{name='Hanoi Garments JSC';country='VN'}; consignee=@{name='Lowlands Apparel BV';country='NL'}; track=2; lc=$false },
  @{ origin='JP Nagoya';   destination='US Los Angeles'; mode='OCEAN'; incoterm='CIF'; hsCode='8708.29'; goodsValue=260000; description='Motor vehicle body parts'; quantity=3000; weightKg=15000; freight=9800; insurance=2600; shipper=@{name='Chubu Auto Components';country='JP'}; consignee=@{name='Pacific Motors Supply';country='US'}; track=4; lc=$true },
  @{ origin='DE Hamburg';  destination='BR Santos';     mode='OCEAN'; incoterm='DAP'; hsCode='7308.90'; goodsValue=310000; description='Steel structures'; quantity=120; weightKg=42000; freight=14500; insurance=3100; shipper=@{name='Rheinstahl Werke';country='DE'}; consignee=@{name='Sao Paulo Infra SA';country='BR'}; track=3; lc=$true },
  @{ origin='FR Le Havre'; destination='SG Singapore';  mode='OCEAN'; incoterm='CIF'; hsCode='2204.21'; goodsValue=78000;  description='Wine of fresh grapes'; quantity=9000; weightKg=13500; freight=5400; insurance=900; shipper=@{name='Bordeaux Vignobles';country='FR'}; consignee=@{name='Marina Bay Cellars';country='SG'}; track=2; lc=$false },
  @{ origin='CN Shenzhen'; destination='GB Felixstowe'; mode='OCEAN'; incoterm='FOB'; hsCode='8517.12'; goodsValue=540000; description='Smartphones'; quantity=6000; weightKg=1800; freight=9100; insurance=2700; shipper=@{name='Pearl River Mobile';country='CN'}; consignee=@{name='Albion Telecom Retail';country='GB'}; track=1; lc=$true },
  @{ origin='BR Santos';   destination='DE Hamburg';    mode='OCEAN'; incoterm='FOB'; hsCode='0901.21'; goodsValue=64000;  description='Roasted coffee'; quantity=18000; weightKg=19000; freight=5900; insurance=600; shipper=@{name='Minas Coffee Export';country='BR'}; consignee=@{name='Hanse Kaffee Rosterei';country='DE'}; track=4; lc=$false },
  @{ origin='US Chicago';  destination='JP Tokyo';      mode='AIR';   incoterm='DDP'; hsCode='9403.60'; goodsValue=120000; description='Wooden office furniture'; quantity=800; weightKg=6400; freight=16000; insurance=1300; shipper=@{name='Great Lakes Furnishings';country='US'}; consignee=@{name='Shibuya Interiors KK';country='JP'}; track=2; lc=$false },
  @{ origin='IN Chennai';  destination='AE Jebel Ali';  mode='OCEAN'; incoterm='CIF'; hsCode='6403.99'; goodsValue=88000;  description='Leather footwear'; quantity=12000; weightKg=7200; freight=4800; insurance=800; shipper=@{name='Chennai Leather Works';country='IN'}; consignee=@{name='Gulf Footwear Trading';country='AE'}; track=3; lc=$false },
  @{ origin='CN Ningbo';   destination='FR Marseille';  mode='OCEAN'; incoterm='CIF'; hsCode='1806.32'; goodsValue=54000;  description='Filled chocolate bars'; quantity=15000; weightKg=9000; freight=5200; insurance=500; shipper=@{name='Ningbo Confectionery';country='CN'}; consignee=@{name='Provence Douceurs';country='FR'}; track=2; lc=$false },
  @{ origin='JP Yokohama'; destination='AU Sydney';     mode='OCEAN'; incoterm='CIF'; hsCode='8703.23'; goodsValue=480000; description='Motor cars 1500-3000cc'; quantity=18; weightKg=27000; freight=15800; insurance=4800; shipper=@{name='Kanto Motors Export';country='JP'}; consignee=@{name='Harbour City Autos';country='AU'}; track=1; lc=$true },
  @{ origin='VN Da Nang';  destination='US Houston';    mode='OCEAN'; incoterm='FOB'; hsCode='9403.60'; goodsValue=70000;  description='Wooden furniture'; quantity=1500; weightKg=11000; freight=6600; insurance=700; shipper=@{name='Central Viet Woodcraft';country='VN'}; consignee=@{name='Lone Star Home Goods';country='US'}; track=4; lc=$false },
  @{ origin='DE Bremerhaven'; destination='IN Nhava Sheva'; mode='OCEAN'; incoterm='DAP'; hsCode='8708.29'; goodsValue=150000; description='Auto body parts'; quantity=2000; weightKg=9500; freight=7700; insurance=1500; shipper=@{name='Weser AutoTeile';country='DE'}; consignee=@{name='Deccan Motors Ltd';country='IN'}; track=3; lc=$false },
  @{ origin='CN Qingdao';  destination='DE Hamburg';    mode='OCEAN'; incoterm='FOB'; hsCode='8517.12'; goodsValue=90000;  description='Smartphones'; quantity=1500; weightKg=600; freight=4000; insurance=800; shipper=@{name='Darkwater Freight';country='CN'}; consignee=@{name='Bavaria Imports GmbH';country='DE'}; track=0; lc=$false },
  @{ origin='RU St Petersburg'; destination='DE Hamburg'; mode='OCEAN'; incoterm='FOB'; hsCode='7308.90'; goodsValue=140000; description='Steel structures'; quantity=90; weightKg=38000; freight=8800; insurance=1400; shipper=@{name='Baltika Metals';country='RU'}; consignee=@{name='Nordhafen Stahl GmbH';country='DE'}; track=0; lc=$false },
  @{ origin='CN Shanghai'; destination='US Long Beach'; mode='OCEAN'; incoterm='CIF'; hsCode='8471.30'; goodsValue=365000; description='Portable laptop computers'; quantity=450; weightKg=2000; freight=8200; insurance=1900; shipper=@{name='Yangtze Digital Mfg';country='CN'}; consignee=@{name='West Coast IT Supply';country='US'}; track=4; lc=$true },
  @{ origin='IN Bangalore'; destination='GB London';    mode='AIR';   incoterm='CIF'; hsCode='3004.90'; goodsValue=210000; description='Pharmaceuticals'; quantity=800; weightKg=700; freight=13500; insurance=1800; shipper=@{name='Deccan Biologics';country='IN'}; consignee=@{name='Thames Medical Imports';country='GB'}; track=4; lc=$true }
)

$created = @()
foreach ($s in $ships) {
  try {
    $r = Post '/shipments' $s
    $created += [pscustomobject]@{ id=$r.id; reference=$r.reference; track=$s.track; lc=$s.lc; held=($s.shipper.country -eq 'RU' -or $s.shipper.name -eq 'Darkwater Freight') }
    Write-Output ("CREATED {0}  {1} -> {2}" -f $r.reference, $s.origin, $s.destination)
  } catch {
    Write-Output ("FAILED create {0}: {1}" -f $s.origin, $_.Exception.Message)
  }
  Start-Sleep -Milliseconds 350
}

Write-Output "--- waiting for sagas (screening -> booking -> docs) ---"
Start-Sleep -Seconds 14

# Issue Letters of Credit on flagged high-value, cleared shipments
foreach ($c in $created) {
  if ($c.lc -and -not $c.held) {
    try { Post '/finance/lc' @{ shipmentId = $c.id } | Out-Null; Write-Output ("LC issued   {0}" -f $c.reference) }
    catch { Write-Output ("LC failed    {0}: {1}" -f $c.reference, $_.Exception.Message) }
  }
}

# Advance tracking checkpoints
$cps = @(
  @{ status='DEPARTED_ORIGIN';      location='Origin port';      description='Vessel/aircraft departed' },
  @{ status='IN_TRANSIT';           location='Main leg';         description='Cargo in transit' },
  @{ status='ARRIVED_DESTINATION';  location='Destination port'; description='Arrived at destination hub' },
  @{ status='DELIVERED';            location='Consignee';        description='Delivered to consignee' }
)
foreach ($c in $created) {
  if ($c.held -or $c.track -le 0) { continue }
  for ($i = 0; $i -lt $c.track -and $i -lt 4; $i++) {
    try {
      $cp = $cps[$i].Clone(); $cp['reference'] = $c.reference
      Post ("/tracking/{0}/checkpoint" -f $c.id) $cp | Out-Null
    } catch { }
    Start-Sleep -Milliseconds 200
  }
  Write-Output ("TRACK x{0}   {1}" -f $c.track, $c.reference)
}

Start-Sleep -Seconds 2
$all = Invoke-RestMethod -Uri ($base + '/shipments')
$byStatus = $all | Group-Object status | ForEach-Object { "{0}={1}" -f $_.Name, $_.Count }
Write-Output ("SEED DONE. total shipments now: {0}" -f $all.Count)
Write-Output ("status: " + ($byStatus -join '  '))
