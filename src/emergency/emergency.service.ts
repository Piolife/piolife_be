/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable prettier/prettier */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Wallet, WalletDocument, TransactionType } from 'src/wallet/schema/wallet.schema';
import {
  EmergencyStock,
  EmergencyStockDocument,
} from './schema/emergency.schema';
import {
  CallEmergencyFormData,
  geoLocationDto,
} from './dto/create-emergency-dto';
import axios from 'axios';
import { WalletService } from 'src/wallet/wallet.service';
import { User, UserDocument } from 'src/user/Schema/user.schema';
import { UserRole, BLOCKED_STATUSES } from 'src/user/enum/user.enum';
import { getDistanceFromLatLonInKm } from 'utils/haversine';
import { StreamService } from 'src/stream/stream.service';
import { NotificationService } from 'src/services/notifications/notification.service';

@Injectable()
export class EmergencyStockService {
  constructor(
    @InjectModel(EmergencyStock.name)
    private stockModel: Model<EmergencyStockDocument>,

    @InjectModel(Wallet.name)
    private walletModel: Model<WalletDocument>,

    private readonly walletService: WalletService, // ✅ Injected here

    @InjectModel(User.name) // ✅ If you want to find nearest providers
    private readonly userModel: Model<UserDocument>,

    @InjectModel(EmergencyStock.name)
    private readonly emergencyStockModel: Model<EmergencyStockDocument>,

    private readonly streamService: StreamService,

    private readonly notificationService: NotificationService,
  ) {}

  async geocodeAddress(formData: geoLocationDto) {
    const fullAddress = `${formData.address}, ${formData.ward}, ${formData.lga}, ${formData.state}`;
    const apiKey = process.env.GOOGLE_MAPS_API_KEY;

    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(fullAddress)}&key=${apiKey}`;
    const res = await axios.get(url);
    if (res.data.status !== 'OK') {
      throw new BadRequestException(
        'Unable to find location for the given address',
      );
    }

    const location = res.data.results[0].geometry.location;
    return {
      latitude: location.lat,
      longitude: location.lng,
    };
  }

  async handleEmergencyRequest(
    userId: string,
    formData: CallEmergencyFormData,
  ) {
    // Resolve incident type (accept either field name)
    const incidentType = formData.incidentType ?? formData.natureOfIncident ?? '';

    // 1️⃣ Resolve coordinates — skip geocoding when GPS coords are provided directly
    let latitude: number;
    let longitude: number;

    if (
      typeof formData.latitude === 'number' &&
      typeof formData.longitude === 'number'
    ) {
      latitude = formData.latitude;
      longitude = formData.longitude;
    } else {
      // No GPS: geocode whatever location details the caller gave
      const parts = [
        formData.address,
        formData.locationDescription,
        formData.landmark,
        formData.ward,
        formData.lga,
        formData.state,
      ].filter((p) => typeof p === 'string' && p.trim());
      if (!parts.length) {
        throw new BadRequestException('Please give the emergency location.');
      }
      const fullAddress = [...parts, 'Nigeria'].join(', ');
      const apiKey = process.env.GOOGLE_MAPS_API_KEY;
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(fullAddress)}&key=${apiKey}`;
      const res = await axios.get(url);
      if (res.data.status !== 'OK') {
        throw new BadRequestException(
          'Unable to find location for the given address',
        );
      }
      const loc = res.data.results[0].geometry.location;
      latitude = loc.lat;
      longitude = loc.lng;
    }

    // 2️⃣ Define the service cost — matches EMERGENCY_COST on the frontend (PC 150,000)
    const serviceCost = 150000;

    // 3️⃣ Check the caller can pay before anything else happens
    const callerWallet = await this.walletService.getWalletByUserId(userId);
    if (!callerWallet) {
      throw new ForbiddenException('Wallet not found for this user.');
    }

    const totalAvailable =
      (callerWallet.balance || 0) + (callerWallet.loanBalance || 0);

    if (totalAvailable < serviceCost) {
      throw new ForbiddenException(
        `Insufficient funds. Required: ${serviceCost}, Available: ${totalAvailable}`,
      );
    }

    // 4️⃣ Find nearest emergency service provider
    const providers = await this.userModel
      .find({ role: UserRole.EMERGENCY_SERVICES, status: { $nin: BLOCKED_STATUSES } })
      .select('-password')
      .exec();

    let nearestProvider: (User & { distance: number }) | null = null;

    for (const provider of providers) {
      if (
        typeof provider.latitude !== 'number' ||
        typeof provider.longitude !== 'number'
      ) {
        continue;
      }

      const distance = getDistanceFromLatLonInKm(
        latitude,
        longitude,
        provider.latitude,
        provider.longitude,
      );

      if (!nearestProvider || distance < nearestProvider.distance) {
        nearestProvider = { ...provider.toObject(), distance };
      }
    }

    if (!nearestProvider) {
      throw new BadRequestException(
        'No emergency service provider available nearby.',
      );
    }

    // 5️⃣ Save the record first, so money never moves for a request the
    //    provider cannot see
    const percentageAmount = 50; // Example 10% cut
    const emergencyRecord = await this.emergencyStockModel.create({
      state: formData.state ?? '',
      ward: formData.ward ?? '',
      lga: formData.lga ?? '',
      natureOfIncident: incidentType,
      address: formData.address ?? formData.locationDescription ?? '',
      landmark: formData.landmark ?? '',
      latitude,
      longitude,
      distanceKm: Math.round(nearestProvider.distance * 10) / 10,
      services_amount: serviceCost,
      percentage_amount: percentageAmount,
      caller: userId,
      facility: nearestProvider._id,
    });

    try {
      await this.walletService.debit(
        userId,
        serviceCost,
        'Emergency service request',
        TransactionType.EMERGENCY_PAYMENT,
      );
    } catch (err) {
      await this.emergencyStockModel.deleteOne({ _id: emergencyRecord._id });
      throw err;
    }

    await this.walletService.credit(
      nearestProvider._id,
      serviceCost,
      'Emergency service response',
      TransactionType.EMERGENCY_REVENUE,
    );

    // Non-fatal — dispatch succeeds even if a notification fails
    try {
      await this.streamService.sendEmergencyAlert(
        nearestProvider._id.toString(),
        { latitude, longitude },
        nearestProvider.distance,
      );
    } catch (streamErr) {
      console.error('Stream emergency alert failed (non-fatal):', streamErr);
    }

    if (nearestProvider.fcmToken) {
      const where = formData.landmark || formData.address || formData.locationDescription || 'GPS location';
      await this.notificationService.sendToDevice(
        nearestProvider.fcmToken,
        '🚨 New emergency',
        `${incidentType || 'Emergency'} · ${where} · ${nearestProvider.distance.toFixed(1)} km away`,
        { type: 'emergency_request', emergencyId: String(emergencyRecord._id) },
      );
    }

    // 6️⃣ Return info for logging or notifying
    return {
      message: 'Emergency request handled successfully',
      incidentLocation: { latitude, longitude },
      emergencyId: emergencyRecord._id,
      // The caller needs to reach the responding ambulance service directly
      provider: {
        id: nearestProvider._id,
        name: nearestProvider.hospitalName || nearestProvider.officerInCharge,
        officerInCharge: nearestProvider.officerInCharge,
        phoneNumber: nearestProvider.phoneNumber,
        distance: Math.round(nearestProvider.distance * 10) / 10,
      },
    };
  }
  async getEmergenciesByFacility(facilityId: string): Promise<any[]> {
    try {
      const emergencies = await this.emergencyStockModel
        .find({ facility: facilityId })
        .sort({ createdAt: -1 })
        .lean();

      // The responder needs to reach the caller
      const callerIds = [...new Set(emergencies.map((e) => e.caller))];
      const callers = await this.userModel
        .find({ _id: { $in: callerIds } })
        .select('firstName lastName phoneNumber')
        .lean();
      const callerMap = Object.fromEntries(callers.map((c: any) => [String(c._id), c]));

      return emergencies.map((e) => ({ ...e, callerUser: callerMap[e.caller] ?? null }));
    } catch (error) {
      throw new Error(
        `Failed to fetch emergencies for facility ${facilityId}: ${error.message}`,
      );
    }
  }
  async getEmergenciesByClient(userId: string): Promise<any[]> {
    // caller = the user who triggered the emergency (field name in EmergencyStock schema)
    return this.stockModel.find({ caller: userId }).sort({ createdAt: -1 }).lean();
  }
}
