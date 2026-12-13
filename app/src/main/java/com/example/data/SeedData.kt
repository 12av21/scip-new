package com.example.data

import com.example.model.AdminBlock
import com.example.model.AdminDistrict
import com.example.model.AdminLocality
import com.example.model.AdminState
import com.example.model.AdminSubDistrict
import com.example.model.AuditLog
import com.example.model.Department
import com.example.model.Incident
import com.example.model.IncidentPriority
import com.example.model.IncidentSeverity
import com.example.model.IncidentStatus
import com.example.model.InspectionChecklist
import com.example.model.InspectionRecord
import com.example.model.LocationSource
import com.example.model.Notification
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.ReportStatus
import com.example.model.UrgencyLevel
import com.example.model.User
import com.example.model.UserRole

object SeedData {

    val DEPARTMENTS = listOf(
        Department(
            id = "DEP-WTR",
            code = "WSD",
            name = "Water & Sewerage Authority",
            description = "Responsible for municipal stormwater drainage, water supply grids, culverts, and sewer maintenance.",
            headName = "Er. Sunita Patel",
            email = "water.operations@scip.gov",
            phone = "+91-11-2345-6701",
            activeIncidentsCount = 3,
            categoriesCovered = listOf("Water & Drainage"),
            createdAt = "2026-01-15T08:00:00Z"
        ),
        Department(
            id = "DEP-ROADS",
            code = "PWD",
            name = "Public Works & Roads Infrastructure",
            description = "Responsible for municipal highways, arterial avenues, resurfacing, bridges, and traffic signage.",
            headName = "Er. Vikram Sharma",
            email = "pwd.roads@scip.gov",
            phone = "+91-11-2345-6702",
            activeIncidentsCount = 4,
            categoriesCovered = listOf("Roads & Traffic", "Structural Safety"),
            createdAt = "2026-01-15T08:00:00Z"
        ),
        Department(
            id = "DEP-SANI",
            code = "MSW",
            name = "Municipal Sanitation & Solid Waste",
            description = "Manages municipal collection containers, neighborhood sweeping, waste disposal, and civic cleanliness.",
            headName = "Smt. Anita Roy",
            email = "sanitation@scip.gov",
            phone = "+91-11-2345-6703",
            activeIncidentsCount = 2,
            categoriesCovered = listOf("Public Sanitation", "Parks & Environment", "Public Health"),
            createdAt = "2026-01-15T08:00:00Z"
        ),
        Department(
            id = "DEP-ELEC",
            code = "PPL",
            name = "Power, Grid & Public Lighting",
            description = "Responsible for streetlight networks, power feeder lines, municipal transformers, and electrical safety.",
            headName = "Er. Devendra Singh",
            email = "power.lighting@scip.gov",
            phone = "+91-11-2345-6704",
            activeIncidentsCount = 2,
            categoriesCovered = listOf("Power & Lighting", "Noise & Disturbance"),
            createdAt = "2026-01-15T08:00:00Z"
        )
    )

    val USERS = listOf(
        User("USR-CIT-01", "Priya Sharma", "citizen.jane@scip.gov", UserRole.CITIZEN, phone = "+91-98765-43220"),
        User("USR-CIT-02", "Rahul Mehta", "citizen.rahul@scip.gov", UserRole.CITIZEN, phone = "+91-98765-43221"),
        User("USR-OFF-01", "Vikram Sharma", "officer.sharma@scip.gov", UserRole.OFFICER, "DEP-ROADS", "Public Works & Roads Infrastructure", "+91-98765-43212"),
        User("USR-DEPT-01", "Er. Sunita Patel", "dept.patel@scip.gov", UserRole.DEPT_OFFICER, "DEP-WTR", "Water & Sewerage Authority", "+91-98765-43213"),
        User("USR-ANL-01", "Dr. Kavita Rao", "analyst.rao@scip.gov", UserRole.ANALYST, phone = "+91-98765-43230"),
        User("USR-AUTH-01", "Dr. Rajesh Gupta", "director@scip.gov", UserRole.AUTHORITY, phone = "+91-98765-43211"),
        User("USR-ADMIN-01", "Adarsh Verma", "admin@scip.gov", UserRole.ADMIN, phone = "+91-98765-43210")
    )

    val REPORTS = listOf(
        Report(
            id = "REP-2026-001",
            title = "Water accumulation near Sector 4 Market entrance",
            description = "Heavy water logging has accumulated right outside the main market entrance. Water level is around 8-10 inches and stagnant, making pedestrian access impossible.",
            category = ReportCategory.WATER_DRAINAGE,
            subcategory = "Water Logging",
            locationName = "Sector 4 Market Entrance",
            latitude = 28.6142,
            longitude = 77.2091,
            citizenId = "USR-CIT-01",
            citizenName = "Priya Sharma",
            citizenEmail = "citizen.jane@scip.gov",
            status = ReportStatus.LINKED,
            urgency = UrgencyLevel.HIGH,
            incidentId = "INC-2026-001",
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            pinCode = "110001",
            locationSource = LocationSource.GPS,
            createdAt = "2026-10-03T07:15:00Z",
            updatedAt = "2026-10-03T07:20:00Z"
        ),
        Report(
            id = "REP-2026-002",
            title = "Main stormwater drain blocked near Sector 4 Market",
            description = "The municipal storm sewer culvert opposite Gate 2 is completely clogged with discarded plastic packaging and silt. Water is backflowing onto the carriageway.",
            category = ReportCategory.WATER_DRAINAGE,
            subcategory = "Clogged Drain",
            locationName = "Sector 4 Market Gate 2",
            latitude = 28.6145,
            longitude = 77.2094,
            citizenId = "USR-CIT-02",
            citizenName = "Rahul Mehta",
            citizenEmail = "citizen.rahul@scip.gov",
            status = ReportStatus.LINKED,
            urgency = UrgencyLevel.HIGH,
            incidentId = "INC-2026-001",
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            pinCode = "110001",
            locationSource = LocationSource.GPS,
            createdAt = "2026-10-03T07:45:00Z",
            updatedAt = "2026-10-03T07:50:00Z"
        ),
        Report(
            id = "REP-2026-003",
            title = "Road flooded outside State Bank branch Sector 4",
            description = "Arterial road surface is submerged under knee-deep water. At least two compact hatchbacks have stalled in the middle of the flooded road trying to cross.",
            category = ReportCategory.ROADS_TRAFFIC,
            subcategory = "Road Flooding",
            locationName = "Sector 4 Market Road, Bank Complex",
            latitude = 28.6140,
            longitude = 77.2088,
            citizenId = "USR-CIT-01",
            citizenName = "Priya Sharma",
            citizenEmail = "citizen.jane@scip.gov",
            status = ReportStatus.LINKED,
            urgency = UrgencyLevel.CRITICAL,
            incidentId = "INC-2026-001",
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            pinCode = "110001",
            locationSource = LocationSource.MANUAL_MAP,
            createdAt = "2026-10-03T08:10:00Z",
            updatedAt = "2026-10-03T08:15:00Z"
        ),
        Report(
            id = "REP-2026-004",
            title = "Severe traffic disruption and gridlock on Market Road",
            description = "Vehicles cannot pass due to deep standing water and blocked drainage culvert. Traffic backup extends over 1.2 kilometers toward the main roundabout.",
            category = ReportCategory.ROADS_TRAFFIC,
            subcategory = "Traffic Congestion",
            locationName = "Sector 4 Market Roundabout Approach",
            latitude = 28.6138,
            longitude = 77.2096,
            citizenId = "USR-CIT-02",
            citizenName = "Rahul Mehta",
            citizenEmail = "citizen.rahul@scip.gov",
            status = ReportStatus.LINKED,
            urgency = UrgencyLevel.HIGH,
            incidentId = "INC-2026-001",
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            pinCode = "110001",
            locationSource = LocationSource.PRESET,
            createdAt = "2026-10-03T08:35:00Z",
            updatedAt = "2026-10-03T08:40:00Z"
        ),
        Report(
            id = "REP-2026-005",
            title = "Heavy tree branch snapped onto high tension powerline",
            description = "A large banyan tree branch broke during early morning winds and is hanging directly across the 11kV electrical distribution wires on West Boulevard.",
            category = ReportCategory.PARKS_ENVIRONMENT,
            subcategory = "Fallen Tree Branch",
            locationName = "West Boulevard, Near Pillar 42",
            latitude = 28.6250,
            longitude = 77.2180,
            citizenId = "USR-CIT-01",
            citizenName = "Priya Sharma",
            citizenEmail = "citizen.jane@scip.gov",
            status = ReportStatus.ASSIGNED,
            urgency = UrgencyLevel.CRITICAL,
            incidentId = "INC-2026-002",
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            pinCode = "110005",
            locationSource = LocationSource.GPS,
            createdAt = "2026-10-02T18:20:00Z",
            updatedAt = "2026-10-02T19:00:00Z"
        ),
        Report(
            id = "REP-2026-006",
            title = "Continuous electrical sparking from transformer pole",
            description = "The overhead transformer pole next to the fallen branch is sparking violently with loud buzzing sounds. Immediate electrocution risk to pedestrians.",
            category = ReportCategory.POWER_LIGHTING,
            subcategory = "Transformer Sparking",
            locationName = "West Boulevard Transformer 14",
            latitude = 28.6253,
            longitude = 77.2184,
            citizenId = "USR-CIT-02",
            citizenName = "Rahul Mehta",
            citizenEmail = "citizen.rahul@scip.gov",
            status = ReportStatus.ASSIGNED,
            urgency = UrgencyLevel.CRITICAL,
            incidentId = "INC-2026-002",
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            pinCode = "110005",
            locationSource = LocationSource.GPS,
            createdAt = "2026-10-02T18:40:00Z",
            updatedAt = "2026-10-02T19:00:00Z"
        ),
        Report(
            id = "REP-2026-007",
            title = "Entire stretch of streetlights dark on West Boulevard",
            description = "Following the transformer sparks, all 16 sodium streetlamps along the 500m avenue have gone completely dark, creating dangerous night driving conditions.",
            category = ReportCategory.POWER_LIGHTING,
            subcategory = "Streetlight Outage",
            locationName = "West Boulevard Avenue",
            latitude = 28.6247,
            longitude = 77.2178,
            citizenId = "USR-CIT-01",
            citizenName = "Priya Sharma",
            citizenEmail = "citizen.jane@scip.gov",
            status = ReportStatus.ASSIGNED,
            urgency = UrgencyLevel.MEDIUM,
            incidentId = "INC-2026-002",
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            pinCode = "110005",
            locationSource = LocationSource.PRESET,
            createdAt = "2026-10-02T19:15:00Z",
            updatedAt = "2026-10-02T19:20:00Z"
        ),
        Report(
            id = "REP-2026-008",
            title = "Dangerous deep crater pothole on Expressway Ramp",
            description = "Pothole measuring approximately 4 feet wide and 6 inches deep on the expressway descent. Vehicles are swerving abruptly to avoid damage.",
            category = ReportCategory.ROADS_TRAFFIC,
            subcategory = "Pothole Crater",
            locationName = "North Industrial Expressway Ramp B",
            latitude = 28.6380,
            longitude = 77.2300,
            citizenId = "USR-CIT-02",
            citizenName = "Rahul Mehta",
            citizenEmail = "citizen.rahul@scip.gov",
            status = ReportStatus.RESOLVED,
            urgency = UrgencyLevel.HIGH,
            incidentId = "INC-2026-003",
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-03",
            pinCode = "110007",
            locationSource = LocationSource.GPS,
            createdAt = "2026-09-28T09:00:00Z",
            updatedAt = "2026-09-30T17:00:00Z"
        ),
        Report(
            id = "REP-2026-009",
            title = "Motorcycle slipped on broken road surface near Industrial Gate",
            description = "Loose gravel and broken asphalt from the large pothole caused a two-wheeler to skid. The rider suffered minor abrasions. Urgent patch work needed.",
            category = ReportCategory.ROADS_TRAFFIC,
            subcategory = "Road Hazard",
            locationName = "North Industrial Expressway, Gate 1",
            latitude = 28.6384,
            longitude = 77.2305,
            citizenId = "USR-CIT-01",
            citizenName = "Priya Sharma",
            citizenEmail = "citizen.jane@scip.gov",
            status = ReportStatus.RESOLVED,
            urgency = UrgencyLevel.HIGH,
            incidentId = "INC-2026-003",
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-03",
            pinCode = "110007",
            locationSource = LocationSource.GPS,
            createdAt = "2026-09-28T10:30:00Z",
            updatedAt = "2026-09-30T17:00:00Z"
        ),
        Report(
            id = "REP-2026-010",
            title = "Commercial garbage dumpster overflowing into pedestrian lane",
            description = "The municipal bin has not been cleared for 4 days. Waste is spilling over 20 meters down the lane, producing an unbearable foul smell and attracting stray animals.",
            category = ReportCategory.PUBLIC_SANITATION,
            subcategory = "Overflowing Bin",
            locationName = "Central Plaza Food Street",
            latitude = 28.6100,
            longitude = 77.2050,
            citizenId = "USR-CIT-01",
            citizenName = "Priya Sharma",
            citizenEmail = "citizen.jane@scip.gov",
            status = ReportStatus.ANALYZED,
            urgency = UrgencyLevel.MEDIUM,
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            pinCode = "110001",
            locationSource = LocationSource.MANUAL_MAP,
            createdAt = "2026-10-02T11:00:00Z",
            updatedAt = "2026-10-02T11:05:00Z"
        ),
        Report(
            id = "REP-2026-011",
            title = "Uncollected plastic debris obstructing stormwater inlet near School",
            description = "Bags of household refuse dumped directly on top of the rainwater intake grate outside City Public School. Rain predicted tomorrow.",
            category = ReportCategory.PUBLIC_SANITATION,
            subcategory = "Illegal Waste Dumping",
            locationName = "School Road, Near City Public School",
            latitude = 28.6105,
            longitude = 77.2054,
            citizenId = "USR-CIT-02",
            citizenName = "Rahul Mehta",
            citizenEmail = "citizen.rahul@scip.gov",
            status = ReportStatus.ANALYZED,
            urgency = UrgencyLevel.MEDIUM,
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            pinCode = "110001",
            locationSource = LocationSource.PRESET,
            createdAt = "2026-10-02T13:20:00Z",
            updatedAt = "2026-10-02T13:25:00Z"
        ),
        Report(
            id = "REP-2026-012",
            title = "Damaged pedestrian bridge railing over drainage canal",
            description = "A 4-meter section of the iron safety railing has rusted through and collapsed into the canal. Severe fall hazard for school children and night pedestrians.",
            category = ReportCategory.STRUCTURAL_SAFETY,
            subcategory = "Broken Railing",
            locationName = "Riverfront Canal Footbridge",
            latitude = 28.6180,
            longitude = 77.2120,
            citizenId = "USR-CIT-01",
            citizenName = "Priya Sharma",
            citizenEmail = "citizen.jane@scip.gov",
            status = ReportStatus.UNDER_REVIEW,
            urgency = UrgencyLevel.HIGH,
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-02",
            pinCode = "110016",
            locationSource = LocationSource.GPS,
            createdAt = "2026-10-01T15:45:00Z",
            updatedAt = "2026-10-01T16:00:00Z"
        ),
        Report(
            id = "REP-2026-013",
            title = "Industrial diesel generator exceeding permitted decibels at night",
            description = "Heavy construction generator operating continuously past 11:30 PM exceeding residential noise standards. Vibrations felt in adjacent apartments.",
            category = ReportCategory.NOISE_DISTURBANCE,
            subcategory = "Night Construction Noise",
            locationName = "Sector 12 Residential Edge",
            latitude = 28.6350,
            longitude = 77.2280,
            citizenId = "USR-CIT-02",
            citizenName = "Rahul Mehta",
            citizenEmail = "citizen.rahul@scip.gov",
            status = ReportStatus.ANALYZED,
            urgency = UrgencyLevel.LOW,
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-02",
            pinCode = "110022",
            locationSource = LocationSource.PRESET,
            createdAt = "2026-10-02T23:30:00Z",
            updatedAt = "2026-10-02T23:35:00Z"
        ),
        Report(
            id = "REP-2026-014",
            title = "Stagnant water and heavy mosquito breeding in open basement pit",
            description = "Abandoned commercial construction basement has 3 feet of green stagnant water. Nearby residents report high incidence of viral fever.",
            category = ReportCategory.PUBLIC_HEALTH,
            subcategory = "Mosquito Vector Breeding",
            locationName = "Sub-City Sector 9 Commercial Plot",
            latitude = 28.6120,
            longitude = 77.2070,
            citizenId = "USR-CIT-01",
            citizenName = "Priya Sharma",
            citizenEmail = "citizen.jane@scip.gov",
            status = ReportStatus.UNDER_REVIEW,
            urgency = UrgencyLevel.HIGH,
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-02",
            pinCode = "110077",
            locationSource = LocationSource.GPS,
            createdAt = "2026-10-01T10:00:00Z",
            updatedAt = "2026-10-01T10:15:00Z"
        )
    )

    val INCIDENTS = listOf(
        Incident(
            id = "INC-2026-001",
            title = "Potential Incident: Concentrated Drainage Failure & Road Flooding at Sector 4 Market",
            category = ReportCategory.WATER_DRAINAGE,
            description = "Algorithmic correlation identified 4 distinct community reports submitted within a 150m perimeter within 90 minutes. Stagnant stormwater and blocked storm culverts have induced arterial road submergence and gridlock on Market Road.",
            locationName = "Sector 4 Market Commercial Corridor",
            latitude = 28.6141,
            longitude = 77.2092,
            radiusMeters = 180,
            reportIds = listOf("REP-2026-001", "REP-2026-002", "REP-2026-003", "REP-2026-004"),
            severity = IncidentSeverity.CRITICAL,
            priority = IncidentPriority.P1_CRITICAL,
            confidence = 0.92,
            status = IncidentStatus.POTENTIAL,
            isAIGenerated = true,
            humanReviewed = false,
            evidence = listOf(
                "4 correlated observations reported within a 150m perimeter in under 1.5 hours",
                "Cascade relationship: Clogged storm culvert (REP-2026-002) causing road flooding (REP-2026-003) and traffic gridlock (REP-2026-004)",
                "High physical hazard: Stalled vehicles reported submerged; pedestrian access blocked",
                "Historical recurrence: Sector 4 identified as repeat low-lying drainage choke point"
            ),
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            createdAt = "2026-10-03T08:45:00Z",
            updatedAt = "2026-10-03T08:45:00Z"
        ),
        Incident(
            id = "INC-2026-002",
            title = "West Boulevard Fallen Tree Branch & Electrical Sparking Hazard",
            category = ReportCategory.POWER_LIGHTING,
            description = "Severe storm damage caused heavy branch collapse across 11kV distribution line, triggering transformer sparking and consecutive blackout of 16 streetlights.",
            locationName = "West Boulevard, Sector 7 Junction",
            latitude = 28.6251,
            longitude = 77.2181,
            radiusMeters = 120,
            reportIds = listOf("REP-2026-005", "REP-2026-006", "REP-2026-007"),
            severity = IncidentSeverity.CRITICAL,
            priority = IncidentPriority.P1_CRITICAL,
            confidence = 0.95,
            status = IncidentStatus.IN_PROGRESS,
            isAIGenerated = true,
            humanReviewed = true,
            reviewedBy = "Dr. Rajesh Gupta (Director)",
            reviewedAt = "2026-10-02T19:30:00Z",
            reviewNotes = "Confirmed by Municipal Control Room. Emergency electrical team dispatched to de-energize feeder line and clear branch.",
            assignedDepartmentId = "DEP-ELEC",
            assignedDepartmentName = "Power, Grid & Public Lighting",
            assignedOfficerId = "USR-OFF-01",
            assignedOfficerName = "Vikram Sharma",
            evidence = listOf(
                "3 community reports documenting electrical hazard, active sparks, and blackout",
                "Emergency verification: Live 11kV wire contact confirmed"
            ),
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-01",
            createdAt = "2026-10-02T19:00:00Z",
            updatedAt = "2026-10-02T19:30:00Z"
        ),
        Incident(
            id = "INC-2026-003",
            title = "North Industrial Expressway Ramp Pothole Hazard & Surface Restoration",
            category = ReportCategory.ROADS_TRAFFIC,
            description = "Deep road depression and loose asphalt on industrial transit arterial causing vehicle damage and two-wheeler skidding risk.",
            locationName = "North Industrial Expressway Ramp B",
            latitude = 28.6382,
            longitude = 77.2302,
            radiusMeters = 90,
            reportIds = listOf("REP-2026-008", "REP-2026-009"),
            severity = IncidentSeverity.HIGH,
            priority = IncidentPriority.P2_HIGH,
            confidence = 0.89,
            status = IncidentStatus.RESOLVED,
            isAIGenerated = true,
            humanReviewed = true,
            reviewedBy = "Vikram Sharma",
            reviewedAt = "2026-09-28T11:00:00Z",
            assignedDepartmentId = "DEP-ROADS",
            assignedDepartmentName = "Public Works & Roads Infrastructure",
            assignedOfficerId = "USR-OFF-01",
            assignedOfficerName = "Vikram Sharma",
            resolutionNotes = "Rapid asphalt cold mix compaction completed. 4m x 2m section resurfaced and leveled. Traffic signage restored.",
            resolvedAt = "2026-09-30T17:00:00Z",
            evidence = listOf(
                "2 reports of vehicle damage and skid on high-speed expressway ramp",
                "Work order WO-2026-449 executed with cold mix asphalt"
            ),
            stateId = "IN-UT-DL",
            districtId = "IN-DIST-DL-03",
            createdAt = "2026-09-28T10:45:00Z",
            updatedAt = "2026-09-30T17:00:00Z"
        )
    )

    val NOTIFICATIONS = listOf(
        Notification(
            id = "NOTIF-01",
            userId = "USR-CIT-01",
            eventType = "report_status_changed",
            title = "Report Analyzed",
            message = "Your report REP-2026-001 (Water accumulation) was analyzed by SCIP and linked to Potential Incident INC-2026-001.",
            priority = "medium",
            read = false,
            relatedEntityId = "REP-2026-001",
            relatedEntityType = "report",
            createdAt = "2026-10-03T07:25:00Z"
        ),
        Notification(
            id = "NOTIF-02",
            userId = "USR-AUTH-01",
            eventType = "incident_created",
            title = "New Potential Incident Detected",
            message = "SCIP Intelligence Agent detected Potential Incident INC-2026-001 (Drainage Failure at Sector 4 Market) with 4 linked observations.",
            priority = "high",
            read = false,
            relatedEntityId = "INC-2026-001",
            relatedEntityType = "incident",
            createdAt = "2026-10-03T08:45:00Z"
        ),
        Notification(
            id = "NOTIF-03",
            userId = "USR-OFF-01",
            eventType = "incident_assigned",
            title = "Incident Assigned",
            message = "You have been assigned to investigate and coordinate Incident INC-2026-002 on West Boulevard.",
            priority = "high",
            read = true,
            relatedEntityId = "INC-2026-002",
            relatedEntityType = "incident",
            createdAt = "2026-10-02T19:30:00Z"
        )
    )

    val AUDIT_LOGS = listOf(
        AuditLog("AUD-001", "LOGIN_SUCCESS", "auth", null, "USR-ADMIN-01", "admin@scip.gov", UserRole.ADMIN, "Administrator logged into SCIP Enterprise Console", "2026-10-03T06:00:00Z"),
        AuditLog("AUD-002", "REPORT_CREATED", "reports", "REP-2026-001", "USR-CIT-01", "citizen.jane@scip.gov", UserRole.CITIZEN, "Citizen submitted observation: Water accumulation near Sector 4 Market", "2026-10-03T07:15:00Z"),
        AuditLog("AUD-003", "AI_ANALYSIS_COMPLETED", "intelligence", "REP-2026-001", "SYSTEM_AI", "ai.pipeline@scip.internal", UserRole.ADMIN, "Automated TF-IDF classification: Category 'Water & Drainage' (confidence: 0.94)", "2026-10-03T07:16:00Z"),
        AuditLog("AUD-004", "INCIDENT_DETECTED", "incidents", "INC-2026-001", "SYSTEM_AI", "ai.agent@scip.internal", UserRole.ADMIN, "DBSCAN Spatio-temporal cluster formed from 4 community reports; proposed as INC-2026-001", "2026-10-03T08:45:00Z"),
        AuditLog("AUD-005", "INCIDENT_REVIEWED", "incidents", "INC-2026-002", "USR-AUTH-01", "director@scip.gov", UserRole.AUTHORITY, "Authority Director reviewed and confirmed AI interpretation into active work order", "2026-10-02T19:30:00Z")
    )

    val INSPECTIONS = listOf(
        InspectionRecord(
            id = "INSP-2026-001",
            incidentId = "INC-2026-001",
            officerId = "USR-OFF-01",
            officerName = "Vikram Sharma",
            verifiedStatus = "verified_match",
            observations = "On-site physical inspection confirmed severe storm sewer blockage with heavy silt and commercial plastic accumulation opposite Gate 2. Stagnant water depth measured at 9 inches.",
            checklist = InspectionChecklist(
                physicalVerification = true,
                safetyHazardAssessed = true,
                structuralDamageChecked = true,
                utilityImpactVerified = false
            ),
            recommendedAction = "Immediate deployment of municipal suction jetting unit and manual culvert clearing by Water & Sewerage team.",
            inspectionDate = "2026-10-03T09:30:00Z",
            createdAt = "2026-10-03T09:30:00Z",
            departmentVerified = true,
            departmentRemarks = "Inspection verified by Department Desk Officer. Suction team dispatched under Work Order #WSD-401.",
            verifiedByOfficerId = "USR-DEPT-01",
            verifiedByOfficerName = "Er. Sunita Patel",
            verifiedAt = "2026-10-03T10:00:00Z"
        )
    )

    val ADMIN_STATES = listOf(
        AdminState("IN-ST-AP", "AP", "Andhra Pradesh", "state"),
        AdminState("IN-ST-AR", "AR", "Arunachal Pradesh", "state"),
        AdminState("IN-ST-AS", "AS", "Assam", "state"),
        AdminState("IN-ST-BR", "BR", "Bihar", "state"),
        AdminState("IN-ST-CT", "CT", "Chhattisgarh", "state"),
        AdminState("IN-ST-GA", "GA", "Goa", "state"),
        AdminState("IN-ST-GJ", "GJ", "Gujarat", "state"),
        AdminState("IN-ST-HR", "HR", "Haryana", "state"),
        AdminState("IN-ST-HP", "HP", "Himachal Pradesh", "state"),
        AdminState("IN-ST-JH", "JH", "Jharkhand", "state"),
        AdminState("IN-ST-KA", "KA", "Karnataka", "state"),
        AdminState("IN-ST-KL", "KL", "Kerala", "state"),
        AdminState("IN-ST-MP", "MP", "Madhya Pradesh", "state"),
        AdminState("IN-ST-MH", "MH", "Maharashtra", "state"),
        AdminState("IN-ST-MN", "MN", "Manipur", "state"),
        AdminState("IN-ST-ML", "ML", "Meghalaya", "state"),
        AdminState("IN-ST-MZ", "MZ", "Mizoram", "state"),
        AdminState("IN-ST-NL", "NL", "Nagaland", "state"),
        AdminState("IN-ST-OR", "OR", "Odisha", "state"),
        AdminState("IN-ST-PB", "PB", "Punjab", "state"),
        AdminState("IN-ST-RJ", "RJ", "Rajasthan", "state"),
        AdminState("IN-ST-SK", "SK", "Sikkim", "state"),
        AdminState("IN-ST-TN", "TN", "Tamil Nadu", "state"),
        AdminState("IN-ST-TG", "TG", "Telangana", "state"),
        AdminState("IN-ST-TR", "TR", "Tripura", "state"),
        AdminState("IN-ST-UP", "UP", "Uttar Pradesh", "state"),
        AdminState("IN-ST-UK", "UK", "Uttarakhand", "state"),
        AdminState("IN-ST-WB", "WB", "West Bengal", "state"),
        AdminState("IN-UT-AN", "AN", "Andaman and Nicobar Islands", "union_territory"),
        AdminState("IN-UT-CH", "CH", "Chandigarh", "union_territory"),
        AdminState("IN-UT-DN", "DN", "Dadra and Nagar Haveli and Daman and Diu", "union_territory"),
        AdminState("IN-UT-DL", "DL", "Delhi", "union_territory"),
        AdminState("IN-UT-LD", "LD", "Lakshadweep", "union_territory"),
        AdminState("IN-UT-PY", "PY", "Puducherry", "union_territory"),
        AdminState("IN-UT-JK", "JK", "Jammu and Kashmir", "union_territory"),
        AdminState("IN-UT-LA", "LA", "Ladakh", "union_territory")
    )

    val ADMIN_DISTRICTS = listOf(
        AdminDistrict("IN-DIST-AP-01", "AP01", "Visakhapatnam", "IN-ST-AP"),
        AdminDistrict("IN-DIST-AP-02", "AP02", "Vijayawada", "IN-ST-AP"),
        AdminDistrict("IN-DIST-DL-01", "DL01", "Central Delhi", "IN-UT-DL"),
        AdminDistrict("IN-DIST-DL-02", "DL02", "South Delhi", "IN-UT-DL"),
        AdminDistrict("IN-DIST-DL-03", "DL03", "North Delhi", "IN-UT-DL"),
        AdminDistrict("IN-DIST-MH-01", "MH01", "Mumbai City", "IN-ST-MH"),
        AdminDistrict("IN-DIST-MH-02", "MH02", "Pune", "IN-ST-MH"),
        AdminDistrict("IN-DIST-KA-01", "KA01", "Bengaluru Urban", "IN-ST-KA"),
        AdminDistrict("IN-DIST-TN-01", "TN01", "Chennai", "IN-ST-TN"),
        AdminDistrict("IN-DIST-WB-01", "WB01", "Kolkata", "IN-ST-WB"),
        AdminDistrict("IN-DIST-UP-01", "UP01", "Lucknow", "IN-ST-UP"),
        AdminDistrict("IN-DIST-RJ-01", "RJ01", "Jaipur", "IN-ST-RJ"),
        AdminDistrict("IN-DIST-GJ-01", "GJ01", "Ahmedabad", "IN-ST-GJ"),
        AdminDistrict("IN-DIST-TG-01", "TG01", "Hyderabad", "IN-ST-TG"),
        AdminDistrict("IN-DIST-BR-01", "BR01", "Patna", "IN-ST-BR"),
        AdminDistrict("IN-DIST-OR-01", "OR01", "Khordha", "IN-ST-OR"),
        AdminDistrict("IN-DIST-PB-01", "PB01", "Ludhiana", "IN-ST-PB"),
        AdminDistrict("IN-DIST-HR-01", "HR01", "Gurugram", "IN-ST-HR"),
        AdminDistrict("IN-DIST-KL-01", "KL01", "Thiruvananthapuram", "IN-ST-KL"),
        AdminDistrict("IN-DIST-MP-01", "MP01", "Bhopal", "IN-ST-MP")
    )

    val ADMIN_SUB_DISTRICTS = listOf(
        AdminSubDistrict("IN-SD-DL-01", "DL01-SD1", "Connaught Place", "IN-DIST-DL-01", "IN-UT-DL"),
        AdminSubDistrict("IN-SD-DL-02", "DL01-SD2", "Karol Bagh", "IN-DIST-DL-01", "IN-UT-DL"),
        AdminSubDistrict("IN-SD-MH-01", "MH01-SD1", "Mumbai City Taluka", "IN-DIST-MH-01", "IN-ST-MH"),
        AdminSubDistrict("IN-SD-KA-01", "KA01-SD1", "Bengaluru North Taluka", "IN-DIST-KA-01", "IN-ST-KA"),
        AdminSubDistrict("IN-SD-UP-01", "UP01-SD1", "Lucknow Tehsil", "IN-DIST-UP-01", "IN-ST-UP"),
        AdminSubDistrict("IN-SD-TN-01", "TN01-SD1", "Chennai Taluka", "IN-DIST-TN-01", "IN-ST-TN")
    )

    val ADMIN_BLOCKS = listOf(
        AdminBlock("IN-BLK-DL-01", "DL01-BLK1", "Central Delhi Block 1", "IN-SD-DL-01", "IN-DIST-DL-01", "IN-UT-DL"),
        AdminBlock("IN-BLK-MH-01", "MH01-BLK1", "Mumbai Block 1", "IN-SD-MH-01", "IN-DIST-MH-01", "IN-ST-MH"),
        AdminBlock("IN-BLK-KA-01", "KA01-BLK1", "Bengaluru North Block 1", "IN-SD-KA-01", "IN-DIST-KA-01", "IN-ST-KA"),
        AdminBlock("IN-BLK-UP-01", "UP01-BLK1", "Lucknow Block 1", "IN-SD-UP-01", "IN-DIST-UP-01", "IN-ST-UP"),
        AdminBlock("IN-BLK-TN-01", "TN01-BLK1", "Chennai Block 1", "IN-SD-TN-01", "IN-DIST-TN-01", "IN-ST-TN")
    )

    val ADMIN_LOCALITIES = listOf(
        AdminLocality("IN-LOC-DL-01", "DL01-L1", "Connaught Place", "IN-BLK-DL-01", "IN-SD-DL-01", "IN-DIST-DL-01", "IN-UT-DL", "urban_locality", "110001"),
        AdminLocality("IN-LOC-DL-02", "DL01-L2", "Karol Bagh", "IN-BLK-DL-01", "IN-SD-DL-02", "IN-DIST-DL-01", "IN-UT-DL", "urban_locality", "110005"),
        AdminLocality("IN-LOC-MH-01", "MH01-L1", "Fort Mumbai", "IN-BLK-MH-01", "IN-SD-MH-01", "IN-DIST-MH-01", "IN-ST-MH", "urban_locality", "400001"),
        AdminLocality("IN-LOC-KA-01", "KA01-L1", "Bengaluru North", "IN-BLK-KA-01", "IN-SD-KA-01", "IN-DIST-KA-01", "IN-ST-KA", "urban_locality", "560001"),
        AdminLocality("IN-LOC-UP-01", "UP01-L1", "Hazratganj", "IN-BLK-UP-01", "IN-SD-UP-01", "IN-DIST-UP-01", "IN-ST-UP", "urban_locality", "226001"),
        AdminLocality("IN-LOC-TN-01", "TN01-L1", "Chennai Central", "IN-BLK-TN-01", "IN-SD-TN-01", "IN-DIST-TN-01", "IN-ST-TN", "urban_locality", "600001")
    )
}
