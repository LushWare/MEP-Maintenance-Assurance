# Maintenance Assurance documentation (Phases 1 to 5)

Start with the [completion report](18-phase-1-completion-report.md). To run the software, see [19](19-software-architecture.md). Phase 2 work starts with [20](20-iot-foundation-mqtt.md) (MQTT uplink). Phase 3 starts with the [assessment](21-phase-3-assessment.md) and ends with the [completion report](28-phase-3-completion-report.md). Phase 4 (anomaly detection and FSM integration) starts with the [assessment](phase-4-assessment.md) and the [architecture](phase-4-architecture.md). Phase 5 (assurance and context awareness) starts with the [assessment](phase-5-assessment.md) and the [architecture](phase-5-architecture.md). Phase 6 (integration, pilot and validation) starts with the [integration audit](phase-6/existing-system-integration-audit.md) and ends with the [completion report](phase-6/phase-6-completion-report.md).

| # | Document |
|---|---|
| 01 | [Existing system assessment](01-existing-system-assessment.md) |
| 02 | [MVP equipment scope](02-mvp-equipment-scope.md) |
| 03 | [IoT hardware architecture](03-iot-hardware-architecture.md) |
| 04 | [Equipment intelligence data model](04-equipment-intelligence-data-model.md) |
| 05 | [Engineering knowledge architecture](05-engineering-knowledge-architecture.md) |
| 06 | [Initial maintenance procedures](06-initial-maintenance-procedures.md) |
| 07 | [Telemetry and event architecture](07-telemetry-and-event-architecture.md) |
| 08 | [Maintenance assurance engine design](08-maintenance-assurance-engine-design.md) |
| 09 | [Database architecture](09-database-architecture.md) |
| 10 | [FSM integration API specification](10-fsm-integration-api-specification.md) |
| 11 | [Context awareness data model](11-context-awareness-data-model.md) |
| 12 | [Overall system architecture](12-overall-system-architecture.md) |
| 13 | [UI/UX specification](13-ui-ux-specification.md) |
| 14 | [Security and governance](14-security-and-governance.md) |
| 15 | [MVP pilot plan](15-mvp-pilot-plan.md) |
| 16 | [Development roadmap](16-development-roadmap.md) |
| 17 | [Technical decisions](17-technical-decisions.md) |
| 18 | [Phase 1 completion report](18-phase-1-completion-report.md) |
| 19 | [Software architecture and running the system](19-software-architecture.md) |
| 20 | [IoT foundation: MQTT uplink (Phase 2, Milestone 1)](20-iot-foundation-mqtt.md) |
| 21 | [Phase 3 assessment: engineering knowledge and digital inspection](21-phase-3-assessment.md) |
| 22 | [Engineering knowledge (Phase 3, Milestone 1)](22-engineering-knowledge.md) |
| 23 | [Rules, triggers and traceable requirements (Phase 3, Milestone 2)](23-rules-and-requirements.md) |
| 24 | [Procedure builder (Phase 3, Milestone 3)](24-procedure-builder.md) |
| 25 | [Inspection forms: answer-based logic, field types and offline capture (Phase 3, Milestone 4)](25-inspection-forms-and-offline.md) |
| 26 | [Clarification requests, the verification report and cited knowledge answers (Phase 3, Milestone 5)](26-review-report-and-knowledge-answers.md) |
| 27 | [Phase 3 testing report (Phase 3, Milestone 6)](27-phase-3-testing-report.md) |
| 28 | [Phase 3 completion report](28-phase-3-completion-report.md) |

Phase 4 documents use the names given in the Phase 4 brief, without numbers:

| Document | Milestone |
|---|---|
| [Phase 4 assessment](phase-4-assessment.md) | before 1 |
| [Phase 4 architecture](phase-4-architecture.md) | 1 |
| [Anomaly detection engine](anomaly-detection-engine.md) | 1 |
| [Threshold detection](threshold-detection.md) | 1 |
| [Trend detection](trend-detection.md) | 2 |
| [Baseline management](baseline-management.md) | 2 |
| [Multi-parameter rules](multi-parameter-rules.md) | 2 |
| [Anomaly classification, confidence, review and recurrence](anomaly-classification.md) | 2 |
| [Condition alert management](condition-alert-management.md) | 3 |
| [Maintenance recommendation engine](maintenance-recommendation-engine.md) | 4 |
| [FSM integration](fsm-integration.md) | 5 |
| [Procedure, inspection and lifecycle integration](procedure-integration.md) | 6 |
| [Monitoring after maintenance](post-maintenance-monitoring.md) | 6 |
| [Work-order synchronisation](work-order-synchronization.md) | 7 |
| [Database schema (Phase 4)](database-schema.md) | 7 |
| [API documentation (Phase 4)](api-documentation.md) | 7 |
| [Event architecture (Phase 4)](event-architecture.md) | 7 |
| [Security and permissions (Phase 4)](security-and-permissions.md) | 7 |
| [Testing and validation (Phase 4)](testing-and-validation.md) | 7 |
| [Pilot deployment guide](pilot-deployment-guide.md) | 7 |


Phase 5 documents (the shared database, API, event, security, testing and pilot documents above gained a Phase 5 section):

| Document | Engine |
|---|---|
| [Phase 5 assessment](phase-5-assessment.md) | — |
| [Phase 5 architecture](phase-5-architecture.md) | both |
| [Maintenance measurement capture](maintenance-measurement-capture.md) | A |
| [Measurement validation and comparability](measurement-validation-and-comparability.md) | A |
| [Maintenance outcome comparison engine](maintenance-outcome-comparison-engine.md) | A |
| [Acceptance criteria engine](acceptance-criteria-engine.md) | A |
| [Maintenance outcome classification](maintenance-outcome-classification.md) | A |
| [Assurance record management](assurance-record-management.md) | A |
| [Assurance review workflow](assurance-review-workflow.md) | A |
| [Assurance exception management](assurance-exception-management.md) | A |
| [Maintenance effectiveness analytics](maintenance-effectiveness-analytics.md) | A |
| [Facility profile management](facility-profile-management.md) | B |
| [Area profile management](area-profile-management.md) | B |
| [Equipment–area relationships](equipment-area-relationships.md) | B |
| [Equipment dependency model](equipment-dependency-model.md) | B |
| [Operating schedule management](operating-schedule-management.md) | B |
| [Context awareness engine](context-awareness-engine.md) | B |
| [Contextual priority management](contextual-priority-management.md) | B |
| [Maintenance assurance dashboard](maintenance-assurance-dashboard.md) | both |

Phase 6 documents (in [phase-6/](phase-6/); all validation is SIMULATED; nothing physical has been commissioned):

| Document |
|---|
| [Implementation plan](phase-6/phase-6-implementation-plan.md) |
| [Existing system integration audit](phase-6/existing-system-integration-audit.md) |
| [End-to-end system architecture](phase-6/end-to-end-system-architecture.md) |
| [IoT and physical commissioning guide](phase-6/iot-and-physical-commissioning-guide.md) |
| [Engineering configuration and commissioning](phase-6/engineering-configuration-and-commissioning.md) |
| [End-to-end workflow validation](phase-6/end-to-end-workflow-validation.md) |
| [Test scenarios and test results](phase-6/test-scenarios-and-test-results.md) |
| [Maintenance outcome verification validation](phase-6/maintenance-outcome-verification-validation.md) |
| [Offline synchronization validation](phase-6/offline-synchronization-validation.md) |
| [Data quality and reliability report](phase-6/data-quality-and-reliability-report.md) |
| [Security and performance validation](phase-6/security-and-performance-validation.md) |
| [Pilot deployment plan](phase-6/pilot-deployment-plan.md) |
| [Pilot performance report (no pilot has run)](phase-6/pilot-performance-report.md) |
| [Product demonstration guide](phase-6/product-demonstration-guide.md) |
| [Defect register](phase-6/defect-register.md) |
| [Phase 6 completion report](phase-6/phase-6-completion-report.md) |
| [Post-MVP development roadmap](phase-6/post-mvp-development-roadmap.md) |

Every limit, interval, tolerance and OEM value is unconfigured until an HVAC engineer approves it. All content and examples in this repository are illustrative drafts.
