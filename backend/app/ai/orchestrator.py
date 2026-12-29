from ..services import search_hospitals, calculate_cost, itinerary, compare_quotations, visa_requirements, reschedule, create_journey, handoff
TOOLS={"search_hospitals":search_hospitals,"calculate_journey_cost":calculate_cost,"generate_medical_itinerary":itinerary,"compare_hospital_quotations":compare_quotations,"identify_missing_quotation_items":compare_quotations,"get_visa_requirements":visa_requirements,"simulate_appointment_rescheduling":reschedule,"create_coordinator_handoff":handoff,"create_journey":create_journey}
class Orchestrator:
    tool_names=["analyze_medical_document","get_patient_case","update_patient_preferences","search_medical_specialties","search_hospitals","search_doctors","get_appointment_slots","get_treatment_packages","compare_hospital_quotations","identify_missing_quotation_items","create_appointment_request","get_visa_requirements","create_visa_assistance_request","search_flights","search_hotels","get_transportation_options","calculate_journey_cost","compare_home_country_cost","generate_medical_itinerary","validate_journey_dependencies","simulate_appointment_rescheduling","get_journey_alerts","create_simulated_booking","create_coordinator_handoff"]
    def execute_tool(self,name,arguments):
        if name not in TOOLS: raise ValueError(f"Tool not allowed: {name}")
        return TOOLS[name](**arguments)
    def definitions(self):
        return [{"type":"function","function":{"name":name,"description":"Validated Ariva AI backend tool","parameters":{"type":"object","properties":{}}}} for name in self.tool_names]
